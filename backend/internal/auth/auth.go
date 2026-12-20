// Package auth 实现邮箱验证码登录：验证码只存 HMAC，登录态为 HMAC 签名 Cookie。
//
// 设计沿用 model-hub：无用户表参与鉴权、无 Redis、无第三方账号；
// uid 由邮箱与 AUTH_UID_SALT 派生，路径和库里都不出现明文邮箱。
package auth

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math/big"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	cookieName    = "toolbox_session"
	cookieVersion = "v1"
)

var (
	emailPattern = regexp.MustCompile(`^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$`)
	codePattern  = regexp.MustCompile(`^[0-9]{6}$`)
)

var (
	// ErrDisabled 表示没有配置密钥，整块登录能力关闭
	ErrDisabled = errors.New("auth: disabled")
	// ErrMailUnavailable 表示没有可用的发信通道
	ErrMailUnavailable = errors.New("auth: mail unavailable")
	// ErrNotAllowed 表示邮箱不在 AUTH_ALLOWED_EMAILS 白名单
	ErrNotAllowed = errors.New("auth: email not allowed")
	// ErrCooldown 表示重发冷却未结束
	ErrCooldown = errors.New("auth: cooldown")
	// ErrTooManyAttempts 表示验证码尝试次数超限
	ErrTooManyAttempts = errors.New("auth: too many attempts")
	// ErrBadCode 表示验证码错误、过期或已使用（对外不区分）
	ErrBadCode = errors.New("auth: bad code")
	// ErrInvalidEmail 表示邮箱格式不合法
	ErrInvalidEmail = errors.New("auth: invalid email")
	// ErrDevLoginDisabled 表示未开启开发登录入口
	ErrDevLoginDisabled = errors.New("auth: dev login disabled")
)

// User 是校验通过的登录身份。
type User struct {
	Email string
	UID   string
	// AuthUID 是统一登录（auth.allenwei.top）的 uid；本地验证码登录时为空。
	AuthUID string
	// SID 指向 auth 的一次登录；本地验证码登录的会话为空。
	SID string
}

type codeEntry struct {
	digest   []byte
	expires  time.Time
	attempts int
}

// Service 持有验证码、频控和发信能力。
type Service struct {
	secret       []byte
	uidSalt      []byte
	sessionTTL   time.Duration
	codeTTL      time.Duration
	maxAttempts  int
	cooldown     time.Duration
	cookieSecure bool
	devCode      bool
	devLogin     bool
	allowed      map[string]bool
	admins       map[string]bool
	allow        Allowlist
	mailer       Mailer

	// DevLoginEnabled 供 /auth/me 告知前端是否展示「跳过邮箱」入口
	DevLoginEnabled bool

	// guard 向 auth 体检 / 撤销统一登录的会话；未启用 SSO 时为 nil（不可用）。
	guard *sessionGuard

	mu    sync.Mutex
	codes map[string]*codeEntry
	last  map[string]time.Time
}

// NewFromEnv 按环境变量装配；未配置 AUTH_SECRET / AUTH_UID_SALT 且未开启开发登录时返回 (nil, nil)。
func NewFromEnv() (*Service, error) {
	secret := strings.TrimSpace(os.Getenv("AUTH_SECRET"))
	salt := strings.TrimSpace(os.Getenv("AUTH_UID_SALT"))
	devLogin := envBool("AUTH_DEV_LOGIN")

	if secret == "" || salt == "" {
		if !devLogin {
			return nil, nil
		}
		// 开发模式：把自动生成的密钥落盘复用，避免每次重启后账号 uid 变化、文档"消失"
		devSecret, devSalt, err := loadOrCreateDevSecrets()
		if err != nil {
			return nil, err
		}
		if secret == "" {
			secret = devSecret
		}
		if salt == "" {
			salt = devSalt
		}
		log.Printf("[auth] 使用开发模式密钥（%s），生产环境请显式配置 AUTH_SECRET / AUTH_UID_SALT", devSecretPath())
	}

	s := &Service{
		secret:          []byte(secret),
		uidSalt:         []byte(salt),
		sessionTTL:      time.Duration(envInt("AUTH_SESSION_DAYS", 7)) * 24 * time.Hour,
		codeTTL:         time.Duration(envInt("AUTH_CODE_TTL_SECONDS", 600)) * time.Second,
		maxAttempts:     envInt("AUTH_CODE_MAX_ATTEMPTS", 5),
		cooldown:        time.Duration(envInt("AUTH_EMAIL_RESEND_SECONDS", 60)) * time.Second,
		cookieSecure:    envBool("AUTH_COOKIE_SECURE"),
		devCode:         envBool("AUTH_DEV_CODE"),
		devLogin:        devLogin,
		DevLoginEnabled: devLogin,
		codes:           make(map[string]*codeEntry),
		last:            make(map[string]time.Time),
	}
	s.guard = newSessionGuard(
		os.Getenv("AUTH_SSO_BASE_URL"),
		os.Getenv("AUTH_SP_SECRET"),
		time.Duration(envInt("AUTH_SESSION_CHECK_SECONDS", 40))*time.Second,
	)
	s.allowed = parseList(os.Getenv("AUTH_ALLOWED_EMAILS"))
	s.admins = parseList(os.Getenv("ADMIN_EMAILS"))
	s.mailer = newMailerFromEnv(s.devCode)
	log.Printf("[auth] enabled (letters=%s, devLogin=%v)", mailerName(s.mailer), devLogin)
	return s, nil
}

// devSecretPath 保存开发模式自动生成的密钥，只在本机使用。
func devSecretPath() string {
	dir, err := os.UserCacheDir()
	if err != nil {
		dir = os.TempDir()
	}
	return filepath.Join(dir, "toolbox", "dev-auth.json")
}

func loadOrCreateDevSecrets() (string, string, error) {
	path := devSecretPath()
	var stored struct {
		Secret string `json:"secret"`
		Salt   string `json:"salt"`
	}
	if body, err := os.ReadFile(path); err == nil {
		if jsonErr := json.Unmarshal(body, &stored); jsonErr == nil && stored.Secret != "" && stored.Salt != "" {
			return stored.Secret, stored.Salt, nil
		}
	}
	random := make([]byte, 32)
	if _, err := rand.Read(random); err != nil {
		return "", "", err
	}
	secret := hex.EncodeToString(random)
	random2 := make([]byte, 32)
	if _, err := rand.Read(random2); err != nil {
		return "", "", err
	}
	stored.Secret, stored.Salt = secret, hex.EncodeToString(random2)
	body, err := json.Marshal(stored)
	if err != nil {
		return "", "", err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return "", "", err
	}
	if err := os.WriteFile(path, body, 0o600); err != nil {
		return "", "", err
	}
	return stored.Secret, stored.Salt, nil
}

func envInt(key string, fallback int) int {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return n
		}
	}
	return fallback
}

func envBool(key string) bool {
	v := strings.ToLower(strings.TrimSpace(os.Getenv(key)))
	return v == "1" || v == "true" || v == "yes" || v == "on"
}

func parseList(raw string) map[string]bool {
	out := map[string]bool{}
	for _, item := range strings.Split(raw, ",") {
		if email := normalizeEmail(item); email != "" {
			out[email] = true
		}
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func normalizeEmail(raw string) string {
	return strings.ToLower(strings.TrimSpace(raw))
}

// Allowlist 是可插拔的白名单数据源（通常是数据库），让管理员在后台加人不用改 env 重启。
//
// 返回值 (allowed, active)：active 表示这份名单里至少有一条规则，
// 用来区分「配了名单但没命中」和「根本没配名单」——后者按自托管默认行为放行全部。
type Allowlist interface {
	CheckLogin(ctx context.Context, email string) (allowed bool, active bool)
}

// SetAllowlist 装配数据库白名单；与 AUTH_ALLOWED_EMAILS 取并集，任何一边命中即放行。
func (s *Service) SetAllowlist(a Allowlist) {
	s.allow = a
}

// AllowedEmails 返回环境变量里的白名单，供后台展示（这部分只读，改 env 才生效）。
func (s *Service) AllowedEmails() []string {
	out := make([]string, 0, len(s.allowed))
	for email := range s.allowed {
		out = append(out, email)
	}
	return out
}

// CookieSecure 供 SSO 的 state Cookie 复用同一套安全属性。
func (s *Service) CookieSecure() bool { return s != nil && s.cookieSecure }

// UID 由邮箱派生，换 AUTH_SECRET 不影响账号数据，换 salt 会导致所有账号对不上。
func (s *Service) UID(email string) string {
	mac := hmac.New(sha256.New, s.uidSalt)
	mac.Write([]byte("email:" + normalizeEmail(email)))
	return hex.EncodeToString(mac.Sum(nil))[:32]
}

// EmailOf 只做基础校验，返回规范化后的邮箱。
func (s *Service) EmailOf(raw string) (string, bool) {
	email := normalizeEmail(raw)
	if !emailPattern.MatchString(email) {
		return "", false
	}
	if !s.IsAllowed(email) {
		return email, false
	}
	return email, true
}

// IsAllowed 判断邮箱能否登录。来源有两处，取并集：
//   - AUTH_ALLOWED_EMAILS（env，部署时定，只读）
//   - 后台维护的白名单表（邮箱或整个域名）
//
// 两处都是空的时候放行全部，保持自托管的开箱即用行为。
func (s *Service) IsAllowed(email string) bool {
	email = normalizeEmail(email)

	fromDB, dbActive := false, false
	if s.allow != nil {
		fromDB, dbActive = s.allow.CheckLogin(context.Background(), email)
		if fromDB {
			return true
		}
	}
	if s.allowed != nil && s.allowed[email] {
		return true
	}
	// 只要有任意一边配了名单，没命中就是拒绝
	return !dbActive && s.allowed == nil
}

// IsAdmin 判断邮箱是否在 ADMIN_EMAILS 里。环境变量是唯一真相源：
// 登录时据此提升账号角色，从名单里删掉不会自动撤权（需要后台手动降级）。
func (s *Service) IsAdmin(email string) bool {
	return s.admins != nil && s.admins[normalizeEmail(email)]
}

// RequestCode 生成并发送验证码；返回重新获取的冷却秒数。
func (s *Service) RequestCode(ctx context.Context, rawEmail string) (int, error) {
	email := normalizeEmail(rawEmail)
	if !emailPattern.MatchString(email) {
		return 0, ErrInvalidEmail
	}
	if !s.IsAllowed(email) {
		return 0, ErrNotAllowed
	}
	if s.mailer == nil {
		return 0, ErrMailUnavailable
	}

	s.mu.Lock()
	if at, ok := s.last[email]; ok {
		if remain := s.cooldown - time.Since(at); remain > 0 {
			s.mu.Unlock()
			return int(remain.Seconds()) + 1, ErrCooldown
		}
	}
	code := randomCode()
	entry := &codeEntry{digest: s.codeDigest(code), expires: time.Now().Add(s.codeTTL)}
	s.codes[email] = entry
	s.last[email] = time.Now()
	s.mu.Unlock()

	if err := s.mailer.SendLoginCode(ctx, email, code); err != nil {
		// 发信失败要放开冷却，方便立刻重试
		s.mu.Lock()
		delete(s.last, email)
		delete(s.codes, email)
		s.mu.Unlock()
		return 0, err
	}
	return int(s.cooldown.Seconds()), nil
}

// VerifyCode 校验验证码；成功即作废。
func (s *Service) VerifyCode(rawEmail, code string) error {
	email := normalizeEmail(rawEmail)
	if !codePattern.MatchString(code) {
		return ErrBadCode
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	entry, ok := s.codes[email]
	if !ok || time.Now().After(entry.expires) {
		delete(s.codes, email)
		return ErrBadCode
	}
	if entry.attempts >= s.maxAttempts {
		delete(s.codes, email)
		return ErrTooManyAttempts
	}
	if subtle.ConstantTimeCompare(entry.digest, s.codeDigest(code)) != 1 {
		entry.attempts++
		return ErrBadCode
	}
	delete(s.codes, email)
	return nil
}

func (s *Service) codeDigest(code string) []byte {
	mac := hmac.New(sha256.New, s.secret)
	mac.Write([]byte("code:" + code))
	return mac.Sum(nil)
}

func randomCode() string {
	n, err := rand.Int(rand.Reader, big.NewInt(1000000))
	if err != nil {
		return "000000"
	}
	return fmt.Sprintf("%06d", n.Int64())
}

// Sign 生成签名 Cookie 值；sid 为空表示本站自签的会话。
func (s *Service) Sign(email, sid, authUID string) (string, int) {
	fields := map[string]any{
		"email": normalizeEmail(email),
		"exp":   time.Now().Add(s.sessionTTL).Unix(),
	}
	if sid != "" {
		fields["sid"] = sid
	}
	if authUID != "" {
		fields["auid"] = authUID
	}
	payload, _ := json.Marshal(fields)
	encoded := base64.RawURLEncoding.EncodeToString(payload)
	mac := hmac.New(sha256.New, s.secret)
	mac.Write([]byte(cookieVersion + "." + encoded))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return cookieVersion + "." + encoded + "." + sig, int(s.sessionTTL.Seconds())
}

// Parse 校验 Cookie，返回登录身份；任何一步失败都视为未登录。
func (s *Service) Parse(value string) (User, bool) {
	parts := strings.Split(value, ".")
	if len(parts) != 3 || parts[0] != cookieVersion {
		return User{}, false
	}
	mac := hmac.New(sha256.New, s.secret)
	mac.Write([]byte(cookieVersion + "." + parts[1]))
	expected := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	if subtle.ConstantTimeCompare([]byte(expected), []byte(parts[2])) != 1 {
		return User{}, false
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return User{}, false
	}
	var payload struct {
		Email string `json:"email"`
		Exp   int64  `json:"exp"`
		SID   string `json:"sid"`
		AUid  string `json:"auid"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil {
		return User{}, false
	}
	if time.Now().Unix() > payload.Exp {
		return User{}, false
	}
	email := normalizeEmail(payload.Email)
	if !emailPattern.MatchString(email) {
		return User{}, false
	}
	return User{Email: email, UID: s.UID(email), AuthUID: payload.AUid, SID: payload.SID}, true
}

// UserFromRequest 从请求 Cookie 取登录身份。
//
// 统一登录签发的会话要再问 auth 一句还在不在：账号被禁用、或用户从别的
// 站点退出时，这里返回 false，本站会话随之失效。
func (s *Service) UserFromRequest(r *http.Request) (User, bool) {
	cookie, err := r.Cookie(cookieName)
	if err != nil {
		return User{}, false
	}
	user, ok := s.Parse(cookie.Value)
	if !ok {
		return User{}, false
	}
	if user.SID != "" && !s.guard.Valid(r.Context(), user.Email, user.SID) {
		return User{}, false
	}
	return user, true
}

// SetCookie 下发登录 Cookie；sid 来自统一登录，本地登录留空。
func (s *Service) SetCookie(w http.ResponseWriter, email, sid, authUID string) {
	value, maxAge := s.Sign(email, sid, authUID)
	http.SetCookie(w, &http.Cookie{
		Name:     cookieName,
		Value:    value,
		Path:     "/",
		HttpOnly: true,
		Secure:   s.cookieSecure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   maxAge,
	})
}

// ClearCookie 清登录态。
func (s *Service) ClearCookie(w http.ResponseWriter) {
	http.SetCookie(w, &http.Cookie{
		Name:     cookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		Secure:   s.cookieSecure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
}

// DevLogin 跳过邮箱验证，直接为该邮箱签发登录态；仅 AUTH_DEV_LOGIN=1 时可用。
func (s *Service) DevLogin(rawEmail string) (string, error) {
	if !s.devLogin {
		return "", ErrDevLoginDisabled
	}
	email := normalizeEmail(rawEmail)
	if !emailPattern.MatchString(email) {
		return "", ErrInvalidEmail
	}
	if !s.IsAllowed(email) {
		return "", ErrNotAllowed
	}
	return email, nil
}

// ---- 发信 ----

// Mailer 只暴露一个方法，换服务商不影响登录逻辑。
type Mailer interface {
	SendLoginCode(ctx context.Context, email, code string) error
}

func mailerName(m Mailer) string {
	switch m.(type) {
	case *resendMailer:
		return "resend"
	case devMailer:
		return "dev"
	case nil:
		return "none"
	default:
		return "custom"
	}
}

func newMailerFromEnv(devCode bool) Mailer {
	provider := strings.ToLower(strings.TrimSpace(os.Getenv("AUTH_EMAIL_PROVIDER")))
	if provider == "dev" || (provider == "" && devCode) {
		return devMailer{}
	}
	key := strings.TrimSpace(os.Getenv("RESEND_API_KEY"))
	from := strings.TrimSpace(os.Getenv("AUTH_EMAIL_FROM"))
	if key == "" || from == "" {
		log.Printf("[auth] mail disabled: RESEND_API_KEY / AUTH_EMAIL_FROM 未配置")
		return nil
	}
	return &resendMailer{key: key, from: from, client: &http.Client{Timeout: 10 * time.Second}}
}

// devMailer 只把验证码打到日志，仅本地联调使用。
type devMailer struct{}

func (devMailer) SendLoginCode(_ context.Context, email, code string) error {
	log.Printf("[auth] dev mail to %s: code=%s", maskEmail(email), code)
	return nil
}

type resendMailer struct {
	key, from string
	client    *http.Client
}

func (m *resendMailer) SendLoginCode(ctx context.Context, email, code string) error {
	ttl := envInt("AUTH_CODE_TTL_SECONDS", 600) / 60
	payload, err := json.Marshal(map[string]any{
		"from":    m.from,
		"to":      []string{email},
		"subject": "Toolbox 登录验证码",
		"text":    fmt.Sprintf("你的 Toolbox 登录验证码是 %s，%d 分钟内有效。若非本人操作，请忽略本邮件。", code, ttl),
		"html":    fmt.Sprintf(`<p>你的 Toolbox 登录验证码是 <strong style="font-size:20px;letter-spacing:4px">%s</strong>，%d 分钟内有效。</p><p style="color:#666">若非本人操作，请忽略本邮件。</p>`, code, ttl),
	})
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://api.resend.com/emails", bytes.NewReader(payload))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+m.key)

	resp, err := m.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return nil
	}
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
	return fmt.Errorf("resend status %d: %s", resp.StatusCode, truncate(string(body), 160))
}

func truncate(s string, max int) string {
	s = strings.TrimSpace(s)
	if len(s) <= max {
		return s
	}
	return s[:max]
}

func maskEmail(email string) string {
	at := strings.IndexByte(email, '@')
	if at <= 1 {
		return email
	}
	return email[:1] + "***" + email[at:]
}

package api

import (
	"bytes"
	"context"
	"crypto/rand"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"
)

//go:embed readingprompt/prompt.txt
var aiPromptWenyan string

//go:embed readingprompt/version.txt
var aiPromptWenyanVersion string

//go:embed readingprompt/translate.txt
var aiPromptTranslate string

//go:embed readingprompt/translate.version.txt
var aiPromptTranslateVersion string

//go:embed checklistprompt/prompt.txt
var aiPromptChecklist string

//go:embed checklistprompt/version.txt
var aiPromptChecklistVersion string

const (
	AIProfileWenyan    = "wenyan"
	AIProfileTranslate = "translate"
	AIProfileChecklist = "checklist"
	aiDefaultProfile   = AIProfileWenyan

	aiMaxRequestBytes    = 64 << 10
	aiMaxUnitsChars      = 3000
	aiMaxUnits           = 12
	aiMaxTitleRunes      = 200
	aiMaxTokens          = 4000
	aiTemperature        = 0.3
	aiMaxChecklistChars  = 10000
	aiChecklistMaxTokens = 3000
)

// aiPromptProfile 一种阅读模式对应的模型、提示词与版本；
// serviceId 按模式区分，切换模式会让旧授权记录失效并重新告知。
type aiPromptProfile struct {
	Name          string
	Model         string
	Prompt        string
	PromptVersion string
	ServiceID     string
}

type AIConfig struct {
	APIKey        string
	BaseURL       string
	RecipientHost string
	Timeout       time.Duration
	Enabled       bool
	Profiles      map[string]aiPromptProfile
	// userKeyCipher 负责加解密用户个人 Key；为空表示服务端未开放个人 Key
	userKeyCipher *aiKeyCipher
	limiter       *aiLimiter
	// dynamicAPIKey 是管理后台下发的服务端 Key（空表示未覆盖，回退到 APIKey）。
	dynamicAPIKey atomic.Value // string
}

func embeddedVersion(value, fallback string) string {
	version := strings.TrimSpace(value)
	if version == "" {
		return fallback
	}
	return version
}

// NewAIConfigFromEnv 读取服务端 AI 配置；未配置 Key 时 Enabled=false，接口返回 ai_disabled。
// 翻译模式可用 SILICONFLOW_MODEL_TRANSLATE 单独指定模型，未配置时沿用文言模式的模型。
func NewAIConfigFromEnv() *AIConfig {
	key := strings.TrimSpace(os.Getenv("SILICONFLOW_API_KEY"))
	base := strings.TrimRight(strings.TrimSpace(os.Getenv("SILICONFLOW_BASE_URL")), "/")
	if base == "" {
		base = "https://api.siliconflow.cn/v1"
	}
	model := strings.TrimSpace(os.Getenv("SILICONFLOW_MODEL"))
	if model == "" {
		model = "Qwen/Qwen2.5-7B-Instruct"
	}
	translateModel := strings.TrimSpace(os.Getenv("SILICONFLOW_MODEL_TRANSLATE"))
	if translateModel == "" {
		translateModel = model
	}
	checklistModel := strings.TrimSpace(os.Getenv("SILICONFLOW_MODEL_CHECKLIST"))
	if checklistModel == "" {
		checklistModel = model
	}
	timeout := 120
	if value, err := strconv.Atoi(os.Getenv("AI_TIMEOUT_SECONDS")); err == nil && value > 0 {
		timeout = value
	}
	host := ""
	if parsed, err := url.Parse(base); err == nil {
		host = parsed.Host
	}
	profiles := map[string]aiPromptProfile{
		AIProfileWenyan: {
			Name:          AIProfileWenyan,
			Model:         model,
			Prompt:        aiPromptWenyan,
			PromptVersion: embeddedVersion(aiPromptWenyanVersion, "wenyan-unknown"),
		},
		AIProfileTranslate: {
			Name:          AIProfileTranslate,
			Model:         translateModel,
			Prompt:        aiPromptTranslate,
			PromptVersion: embeddedVersion(aiPromptTranslateVersion, "translate-unknown"),
		},
		AIProfileChecklist: {
			Name:          AIProfileChecklist,
			Model:         checklistModel,
			Prompt:        aiPromptChecklist,
			PromptVersion: embeddedVersion(aiPromptChecklistVersion, "checklist-unknown"),
		},
	}
	for name, profile := range profiles {
		profile.ServiceID = fmt.Sprintf("%s|%s|%s", host, profile.Model, profile.PromptVersion)
		profiles[name] = profile
	}
	return &AIConfig{
		APIKey:        key,
		BaseURL:       base,
		RecipientHost: host,
		Timeout:       time.Duration(timeout) * time.Second,
		Enabled:       key != "" && host != "",
		Profiles:      profiles,
		userKeyCipher: newAIKeyCipher(os.Getenv("USER_AI_KEY_SECRET")),
		// 只翻译当前页后请求量明显下降；60 次/分钟仍能挡住把代理当通用 LLM 刷的用法。
		limiter: newAILimiter(60, time.Minute),
	}
}

// profile 返回指定模式；空名称回退到默认模式，未知模式返回 false。
func (c *AIConfig) profile(name string) (aiPromptProfile, bool) {
	if c == nil {
		return aiPromptProfile{}, false
	}
	if name == "" {
		name = aiDefaultProfile
	}
	profile, ok := c.Profiles[name]
	return profile, ok
}

type aiUnit struct {
	Index int    `json:"index"`
	Text  string `json:"text"`
}

func buildAIUnitUserMessage(bookTitle string, units []aiUnit) string {
	var builder strings.Builder
	builder.WriteString("【书名】")
	builder.WriteString(bookTitle)
	builder.WriteString("\n【待译单元】\n")
	for index, unit := range units {
		if index > 0 {
			builder.WriteString("\n\n")
		}
		builder.WriteString(fmt.Sprintf("【单元%d】\n%s", index+1, unit.Text))
	}
	return builder.String()
}

func runeCount(value string) int {
	return utf8.RuneCountInString(value)
}

func mapUpstreamError(status int) (string, string) {
	switch status {
	case http.StatusUnauthorized, http.StatusForbidden:
		return "ai_unauthorized", "AI 服务认证失败，请检查服务端配置"
	case http.StatusTooManyRequests:
		return "ai_rate_limited", "请求过于频繁，请稍后重试"
	case http.StatusGatewayTimeout:
		return "ai_timeout", "翻译超时"
	default:
		return "ai_upstream_error", "AI 服务暂时不可用"
	}
}

// aiUpstreamMessage 按实际使用的 Key 来源返回更明确的认证错误。
func aiUpstreamMessage(status int, source aiKeySource) (string, string) {
	if status == http.StatusForbidden {
		return "ai_forbidden", "当前 Key 无权使用该模型，请检查 Key 或模型权限"
	}
	code, message := mapUpstreamError(status)
	if code != "ai_unauthorized" {
		return code, message
	}
	switch source {
	case aiKeyUser:
		message = "个人 Key 认证失败，请到「AI 设置」检查或重新填写"
	case aiKeyServer:
		message = "服务端 Key 认证失败，请检查 SILICONFLOW_API_KEY 或模型权限"
	case aiKeyServerFallback:
		message = "个人 Key 无法解密，已回退服务端 Key；请到「AI 设置」重新保存"
	}
	return code, message
}

type requestIDKey struct{}

func newRequestID() string {
	buf := make([]byte, 8)
	if _, err := rand.Read(buf); err != nil {
		return strconv.FormatInt(time.Now().UnixNano(), 16)
	}
	return hex.EncodeToString(buf)
}

func requestIDOf(r *http.Request) string {
	value, _ := r.Context().Value(requestIDKey{}).(string)
	return value
}

func withRequestID(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id := newRequestID()
		w.Header().Set("X-Request-Id", id)
		next(w, r.WithContext(context.WithValue(r.Context(), requestIDKey{}, id)))
	}
}

func writeAIError(w http.ResponseWriter, r *http.Request, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"error": map[string]string{
			"code":      code,
			"message":   message,
			"requestId": requestIDOf(r),
		},
	})
}

func remoteIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

type aiLimiter struct {
	mu       sync.Mutex
	capacity int
	window   time.Duration
	hits     map[string][]time.Time
	active   map[string]int
}

func newAILimiter(capacity int, window time.Duration) *aiLimiter {
	return &aiLimiter{
		capacity: capacity,
		window:   window,
		hits:     make(map[string][]time.Time),
		active:   make(map[string]int),
	}
}

// acquire 同时限制每分钟次数与单用户并发；被拒绝时返回建议等待秒数。
func (l *aiLimiter) acquire(key string) (func(), int, bool) {
	l.mu.Lock()
	defer l.mu.Unlock()

	now := time.Now()
	hits := l.hits[key]
	kept := hits[:0]
	for _, at := range hits {
		if now.Sub(at) < l.window {
			kept = append(kept, at)
		}
	}
	if len(kept) >= l.capacity {
		retry := int(l.window.Seconds()) - int(now.Sub(kept[0]).Seconds())
		if retry < 1 {
			retry = 1
		}
		l.hits[key] = kept
		return nil, retry, false
	}
	if l.active[key] > 0 {
		l.hits[key] = kept
		return nil, 5, false
	}
	l.hits[key] = append(kept, now)
	l.active[key]++
	if len(l.hits) > 20000 {
		for k, list := range l.hits {
			if len(list) == 0 || now.Sub(list[len(list)-1]) >= l.window {
				delete(l.hits, k)
			}
		}
	}
	return func() {
		l.mu.Lock()
		if l.active[key] > 0 {
			l.active[key]--
		}
		if l.active[key] == 0 {
			delete(l.active, key)
		}
		l.mu.Unlock()
	}, 0, true
}

func (s *Server) aiAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if s.auth == nil {
			writeAIError(w, r, http.StatusServiceUnavailable, "auth_disabled", "登录能力未启用，AI 阅读不可用")
			return
		}
		user, ok := s.auth.UserFromRequest(r)
		if !ok {
			writeAIError(w, r, http.StatusUnauthorized, "unauthenticated", "请先登录")
			return
		}
		next(w, r.WithContext(context.WithValue(r.Context(), userCtxKey{}, user)))
	}
}

func (s *Server) aiConfig(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if s.ai == nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"enabled":          false,
			"serverKeyEnabled": false,
			"userKeyEnabled":   false,
			"userKeySet":       false,
			"promptVersion":    embeddedVersion(aiPromptWenyanVersion, "wenyan-unknown"),
		})
		return
	}
	userKeySet := false
	if s.ai.userKeyCipher != nil && s.aiKeys != nil {
		if user, ok := userOf(r); ok {
			record, err := s.aiKeys.GetUserAIKey(r.Context(), user.UID)
			userKeySet = err == nil && record != nil
		}
	}
	profiles := make(map[string]any, len(s.ai.Profiles))
	for name, profile := range s.ai.Profiles {
		profiles[name] = map[string]any{
			"model":         profile.Model,
			"promptVersion": profile.PromptVersion,
			"serviceId":     profile.ServiceID,
		}
	}
	def := s.ai.Profiles[aiDefaultProfile]
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled":          s.ai.serverKeyEnabled() || userKeySet,
		"serverKeyEnabled": s.ai.serverKeyEnabled(),
		"userKeyEnabled":   s.ai.userKeyCipher != nil,
		"userKeySet":       userKeySet,
		"model":            def.Model,
		"promptVersion":    def.PromptVersion,
		"recipientHost":    s.ai.RecipientHost,
		"serviceId":        def.ServiceID,
		"profiles":         profiles,
	})
}

func (s *Server) aiReading(w http.ResponseWriter, r *http.Request) {
	started := time.Now()
	status := http.StatusOK
	modelForLog := ""
	keySource := aiKeyNone
	defer func() {
		log.Printf("[ai] requestId=%s status=%d duration=%s model=%s keySource=%s",
			requestIDOf(r), status, time.Since(started).Round(time.Millisecond), modelForLog, keySource)
	}()

	apiKey, source, hasKey := s.resolveAIKey(r)
	keySource = source
	if !hasKey {
		status = http.StatusServiceUnavailable
		writeAIError(w, r, status, "ai_disabled", "AI 阅读未配置")
		return
	}

	user, _ := userOf(r)
	release, retry, ok := s.ai.limiter.acquire(user.UID + "|" + remoteIP(r))
	if !ok {
		status = http.StatusTooManyRequests
		w.Header().Set("Retry-After", strconv.Itoa(retry))
		writeAIError(w, r, status, "ai_rate_limited", "请求过于频繁，请稍后重试")
		return
	}
	defer release()

	r.Body = http.MaxBytesReader(w, r.Body, aiMaxRequestBytes)
	var body struct {
		Profile   string   `json:"profile"`
		BookTitle string   `json:"bookTitle"`
		Units     []aiUnit `json:"units"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			status = http.StatusRequestEntityTooLarge
			writeAIError(w, r, status, "payload_too_large", "请求内容超过上限")
			return
		}
		status = http.StatusBadRequest
		writeAIError(w, r, status, "invalid_argument", "请求体格式不正确")
		return
	}

	profile, ok := s.ai.profile(strings.TrimSpace(body.Profile))
	if !ok {
		status = http.StatusBadRequest
		writeAIError(w, r, status, "invalid_argument", "不支持的 AI 阅读模式")
		return
	}
	modelForLog = profile.Model

	bookTitle := strings.TrimSpace(body.BookTitle)
	if bookTitle == "" || len(body.Units) == 0 {
		status = http.StatusBadRequest
		writeAIError(w, r, status, "invalid_argument", "书名和待译单元不能为空")
		return
	}
	units := make([]aiUnit, 0, len(body.Units))
	totalUnits := 0
	for _, unit := range body.Units {
		text := strings.TrimSpace(unit.Text)
		if text == "" {
			status = http.StatusBadRequest
			writeAIError(w, r, status, "invalid_argument", "待译单元不能为空")
			return
		}
		totalUnits += runeCount(text)
		units = append(units, aiUnit{Text: text})
	}
	if len(units) > aiMaxUnits || totalUnits > aiMaxUnitsChars ||
		runeCount(bookTitle) > aiMaxTitleRunes {
		status = http.StatusRequestEntityTooLarge
		writeAIError(w, r, status, "payload_too_large", "请求内容超过上限")
		return
	}

	payload, err := json.Marshal(map[string]any{
		"model": profile.Model,
		"messages": []map[string]string{
			{"role": "system", "content": strings.TrimSpace(profile.Prompt)},
			{"role": "user", "content": buildAIUnitUserMessage(bookTitle, units)},
		},
		"stream":      true,
		"temperature": aiTemperature,
		"max_tokens":  aiMaxTokens,
	})
	if err != nil {
		status = http.StatusInternalServerError
		writeAIError(w, r, status, "ai_upstream_error", "AI 服务暂时不可用")
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), s.ai.Timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.ai.BaseURL+"/chat/completions", bytes.NewReader(payload))
	if err != nil {
		status = http.StatusInternalServerError
		writeAIError(w, r, status, "ai_upstream_error", "AI 服务暂时不可用")
		return
	}
	req.Header.Set("Authorization", "Bearer "+apiKey)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "text/event-stream")

	client := &http.Client{
		// 不跟随重定向，避免实际接收方与配置接口披露的域名不一致
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	resp, err := client.Do(req)
	if err != nil {
		if r.Context().Err() != nil {
			return
		}
		if errors.Is(err, context.DeadlineExceeded) || os.IsTimeout(err) {
			status = http.StatusGatewayTimeout
			writeAIError(w, r, status, "ai_timeout", "翻译超时")
			return
		}
		status = http.StatusBadGateway
		writeAIError(w, r, status, "ai_upstream_error", "AI 服务暂时不可用")
		return
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 8<<10))
		code, message := aiUpstreamMessage(resp.StatusCode, keySource)
		status = http.StatusBadGateway
		if code == "ai_rate_limited" {
			status = http.StatusTooManyRequests
			if value := resp.Header.Get("Retry-After"); value != "" {
				w.Header().Set("Retry-After", value)
			}
		} else if code == "ai_timeout" {
			status = http.StatusGatewayTimeout
		}
		writeAIError(w, r, status, code, message)
		return
	}

	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	status = http.StatusOK

	// 只放宽 AI 路由的写期限，不改其它接口的 60s 默认值
	if controller := http.NewResponseController(w); controller != nil {
		_ = controller.SetWriteDeadline(time.Now().Add(s.ai.Timeout))
	}

	flusher, _ := w.(http.Flusher)
	buf := make([]byte, 8<<10)
	for {
		n, readErr := resp.Body.Read(buf)
		if n > 0 {
			if _, writeErr := w.Write(buf[:n]); writeErr != nil {
				return
			}
			if flusher != nil {
				flusher.Flush()
			}
		}
		if readErr != nil {
			return
		}
	}
}

// aiChecklist 接收一段未格式化文本，调用模型返回结构化 JSON 文本。
// 只做代理与限流，不落库、不记录正文；JSON 解析和清洗由前端完成。
func (s *Server) aiChecklist(w http.ResponseWriter, r *http.Request) {
	started := time.Now()
	status := http.StatusOK
	modelForLog := ""
	keySource := aiKeyNone
	defer func() {
		log.Printf("[ai] requestId=%s status=%d duration=%s model=%s keySource=%s",
			requestIDOf(r), status, time.Since(started).Round(time.Millisecond), modelForLog, keySource)
	}()

	apiKey, source, hasKey := s.resolveAIKey(r)
	keySource = source
	if !hasKey {
		status = http.StatusServiceUnavailable
		writeAIError(w, r, status, "ai_disabled", "AI 整理未配置")
		return
	}

	user, _ := userOf(r)
	release, retry, ok := s.ai.limiter.acquire(user.UID + "|" + remoteIP(r))
	if !ok {
		status = http.StatusTooManyRequests
		w.Header().Set("Retry-After", strconv.Itoa(retry))
		writeAIError(w, r, status, "ai_rate_limited", "请求过于频繁，请稍后重试")
		return
	}
	defer release()

	r.Body = http.MaxBytesReader(w, r.Body, aiMaxRequestBytes)
	var body struct {
		Text string `json:"text"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			status = http.StatusRequestEntityTooLarge
			writeAIError(w, r, status, "payload_too_large", "请求内容超过上限")
			return
		}
		status = http.StatusBadRequest
		writeAIError(w, r, status, "invalid_argument", "请求体格式不正确")
		return
	}

	text := strings.TrimSpace(body.Text)
	if text == "" {
		status = http.StatusBadRequest
		writeAIError(w, r, status, "invalid_argument", "请粘贴需要整理的清单内容")
		return
	}
	if runeCount(text) > aiMaxChecklistChars {
		status = http.StatusRequestEntityTooLarge
		writeAIError(w, r, status, "payload_too_large", "内容过长，请精简后再试")
		return
	}

	profile, ok := s.ai.profile(AIProfileChecklist)
	if !ok {
		status = http.StatusInternalServerError
		writeAIError(w, r, status, "ai_upstream_error", "AI 整理未配置")
		return
	}
	modelForLog = profile.Model

	payload, err := json.Marshal(map[string]any{
		"model": profile.Model,
		"messages": []map[string]string{
			{"role": "system", "content": strings.TrimSpace(profile.Prompt)},
			{"role": "user", "content": text},
		},
		"stream":      false,
		"temperature": 0.1,
		"max_tokens":  aiChecklistMaxTokens,
		"response_format": map[string]string{
			"type": "json_object",
		},
	})
	if err != nil {
		status = http.StatusInternalServerError
		writeAIError(w, r, status, "ai_upstream_error", "AI 服务暂时不可用")
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), s.ai.Timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.ai.BaseURL+"/chat/completions", bytes.NewReader(payload))
	if err != nil {
		status = http.StatusInternalServerError
		writeAIError(w, r, status, "ai_upstream_error", "AI 服务暂时不可用")
		return
	}
	req.Header.Set("Authorization", "Bearer "+apiKey)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	client := &http.Client{
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	resp, err := client.Do(req)
	if err != nil {
		if r.Context().Err() != nil {
			return
		}
		if errors.Is(err, context.DeadlineExceeded) || os.IsTimeout(err) {
			status = http.StatusGatewayTimeout
			writeAIError(w, r, status, "ai_timeout", "AI 整理超时")
			return
		}
		status = http.StatusBadGateway
		writeAIError(w, r, status, "ai_upstream_error", "AI 服务暂时不可用")
		return
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 8<<10))
		code, message := aiUpstreamMessage(resp.StatusCode, keySource)
		status = http.StatusBadGateway
		if code == "ai_rate_limited" {
			status = http.StatusTooManyRequests
			if value := resp.Header.Get("Retry-After"); value != "" {
				w.Header().Set("Retry-After", value)
			}
		} else if code == "ai_timeout" {
			status = http.StatusGatewayTimeout
			message = "AI 整理超时"
		}
		writeAIError(w, r, status, code, message)
		return
	}

	var upstream struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&upstream); err != nil ||
		len(upstream.Choices) == 0 || strings.TrimSpace(upstream.Choices[0].Message.Content) == "" {
		status = http.StatusBadGateway
		writeAIError(w, r, status, "ai_upstream_error", "AI 没有返回可用内容，请重试")
		return
	}

	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]string{
		"content": upstream.Choices[0].Message.Content,
	})
}

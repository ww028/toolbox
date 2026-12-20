package api

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// 统一登录（SSO，auth.allenwei.top）接入。
//
// toolbox 作为 SP：跳 auth 登录 → 带 ticket 回 /api/v1/auth/callback →
// 用站间密钥换 email → 复用原有的 UID 派生 + SetCookie。库里的 owner 仍
// 然是邮箱派生的 uid，历史数据不动。
const ssoStateCookie = "toolbox_sso_state"

func (s *Server) ssoEnabled() bool {
	return s.auth != nil && s.ssoBaseURL != "" && s.ssoPublicURL != "" &&
		s.spSecret != "" && s.spHost != ""
}

func (s *Server) authSSOStart(w http.ResponseWriter, r *http.Request) {
	if !s.ssoEnabled() {
		writeError(w, http.StatusServiceUnavailable, "sso_disabled", "统一登录未启用")
		return
	}
	state := ssoRandomToken()
	if state == "" {
		writeError(w, http.StatusInternalServerError, "internal", "生成登录状态失败")
		return
	}
	next := ssoSafeNext(r.URL.Query().Get("next"))
	value := state + "|" + base64.RawURLEncoding.EncodeToString([]byte(next))
	http.SetCookie(w, &http.Cookie{
		Name:     ssoStateCookie,
		Value:    value,
		Path:     "/",
		HttpOnly: true,
		Secure:   s.auth.CookieSecure(),
		SameSite: http.SameSiteLaxMode,
		// 30 分钟：必须覆盖验证码有效期（10 分钟）加上查收/重发的时间
		MaxAge: 1800,
	})

	base := s.appBaseURL
	if base == "" {
		base = "https://" + r.Host
	}
	callback := strings.TrimRight(base, "/") + "/api/v1/auth/callback"
	loginURL := strings.TrimRight(s.ssoPublicURL, "/") + "/login?redirect=" +
		url.QueryEscape(callback) + "&state=" + url.QueryEscape(state)
	http.Redirect(w, r, loginURL, http.StatusFound)
}

func (s *Server) authSSOCallback(w http.ResponseWriter, r *http.Request) {
	if !s.ssoEnabled() {
		writeError(w, http.StatusServiceUnavailable, "sso_disabled", "统一登录未启用")
		return
	}
	cookie, err := r.Cookie(ssoStateCookie)
	if err != nil || cookie.Value == "" {
		writeError(w, http.StatusBadRequest, "invalid_state", "登录状态已过期，请重新登录")
		return
	}
	// state 一次性：读到就清掉。
	http.SetCookie(w, &http.Cookie{
		Name:     ssoStateCookie,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		Secure:   s.auth.CookieSecure(),
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})

	parts := strings.SplitN(cookie.Value, "|", 2)
	expect := parts[0]
	next := "/"
	if len(parts) == 2 {
		if raw, err := base64.RawURLEncoding.DecodeString(parts[1]); err == nil {
			next = ssoSafeNext(string(raw))
		}
	}

	ticket := strings.TrimSpace(r.URL.Query().Get("ticket"))
	state := strings.TrimSpace(r.URL.Query().Get("state"))
	if ticket == "" || state == "" || state != expect {
		writeError(w, http.StatusBadRequest, "invalid_state", "登录状态校验失败，请重试")
		return
	}

	email, authUID, sid, err := s.consumeTicket(r.Context(), ticket)
	if err != nil {
		log.Printf("sso consume ticket: %v", err)
		writeError(w, http.StatusBadGateway, "sso_failed", "统一登录校验失败，请重试")
		return
	}

	// 本站名单要在这里再判一次：SSO 不走发码接口，少了这一步，auth 里任何
	// 验证过的邮箱都能登录本站，env 与后台维护的白名单都会被绕过。
	if s.auth == nil || !s.auth.IsAllowed(email) {
		writeError(w, http.StatusForbidden, "email_not_allowed", "该邮箱不在允许名单内")
		return
	}

	uid := s.auth.UID(email)
	if s.svc != nil {
		if _, _, err := s.svc.EnsureAccount(r.Context(), uid, email); err != nil {
			log.Printf("sso ensure account: %v", err)
			writeError(w, http.StatusServiceUnavailable, "account_unavailable", "账号登记失败，请稍后重试")
			return
		}
	}
	// sid 存进本站会话，后续体检与全局退出都靠它。
	s.auth.SetCookie(w, email, sid, authUID)
	http.Redirect(w, r, next, http.StatusFound)
}

// consumeTicket 用站间密钥向 auth 换身份；ticket 只由服务端消费。
func (s *Server) consumeTicket(ctx context.Context, ticket string) (string, string, string, error) {
	payload, err := json.Marshal(map[string]string{"ticket": ticket, "host": s.spHost})
	if err != nil {
		return "", "", "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost,
		strings.TrimRight(s.ssoBaseURL, "/")+"/api/consume", bytes.NewReader(payload))
	if err != nil {
		return "", "", "", err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-SP-Key", s.spSecret)

	client := &http.Client{Timeout: 5 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return "", "", "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", "", "", fmt.Errorf("consume ticket: status %d", resp.StatusCode)
	}
	var out struct {
		Email string `json:"email"`
		UID   string `json:"uid"`
		SID   string `json:"sid"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 8<<10)).Decode(&out); err != nil {
		return "", "", "", err
	}
	email := strings.ToLower(strings.TrimSpace(out.Email))
	if email == "" {
		return "", "", "", errors.New("consume ticket: empty email")
	}
	return email, strings.TrimSpace(out.UID), strings.TrimSpace(out.SID), nil
}

func ssoRandomToken() string {
	buf := make([]byte, 24)
	if _, err := rand.Read(buf); err != nil {
		return ""
	}
	return base64.RawURLEncoding.EncodeToString(buf)
}

// ssoSafeNext 只接受站内绝对路径，挡掉 //evil.com 这类开放重定向。
func ssoSafeNext(raw string) string {
	raw = strings.TrimSpace(raw)
	if strings.HasPrefix(raw, "/") && !strings.HasPrefix(raw, "//") && !strings.Contains(raw, "\\") {
		return raw
	}
	return "/"
}

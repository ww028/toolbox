package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"strconv"
	"time"

	"github.com/ww028/toolbox/backend/internal/auth"
	"github.com/ww028/toolbox/backend/internal/telemetry"
)

type userCtxKey struct{}

func (s *Server) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if s.auth == nil {
			writeError(w, http.StatusServiceUnavailable, "auth_disabled", "登录能力未启用，请配置 AUTH_SECRET 与 AUTH_UID_SALT")
			return
		}
		user, ok := s.auth.UserFromRequest(r)
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthenticated", "请先登录")
			return
		}
		next(w, r.WithContext(context.WithValue(r.Context(), userCtxKey{}, user)))
	}
}

func userOf(r *http.Request) (auth.User, bool) {
	user, ok := r.Context().Value(userCtxKey{}).(auth.User)
	return user, ok
}

func ownerOf(r *http.Request) string {
	user, ok := userOf(r)
	if !ok {
		return ""
	}
	return user.UID
}

func (s *Server) authRequest(w http.ResponseWriter, r *http.Request) {
	if s.auth == nil {
		writeError(w, http.StatusServiceUnavailable, "auth_disabled", "登录能力未启用")
		return
	}
	var body struct {
		Email string `json:"email"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 8<<10)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_argument", "请求体需为 {\"email\": \"...\"}")
		return
	}

	retryAfter, err := s.auth.RequestCode(r.Context(), body.Email)
	if err != nil {
		switch {
		case errors.Is(err, auth.ErrInvalidEmail):
			writeError(w, http.StatusBadRequest, "invalid_email", "邮箱格式不正确")
		case errors.Is(err, auth.ErrNotAllowed):
			writeError(w, http.StatusForbidden, "email_not_allowed", "该邮箱不在允许名单内")
		case errors.Is(err, auth.ErrCooldown):
			w.Header().Set("Retry-After", itoa(retryAfter))
			writeError(w, http.StatusTooManyRequests, "cooldown", "发送太频繁，请稍后再试")
		case errors.Is(err, auth.ErrMailUnavailable):
			writeError(w, http.StatusServiceUnavailable, "mail_unavailable", "服务端未配置发信通道")
		default:
			log.Printf("auth request: %v", err)
			writeError(w, http.StatusBadGateway, "mail_failed", "验证码邮件发送失败，请稍后重试")
		}
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "expiresIn": 600, "retryAfter": retryAfter})
}

func (s *Server) authVerify(w http.ResponseWriter, r *http.Request) {
	if s.auth == nil {
		writeError(w, http.StatusServiceUnavailable, "auth_disabled", "登录能力未启用")
		return
	}
	var body struct {
		Email string `json:"email"`
		Code  string `json:"code"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 8<<10)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_argument", "请求体需为 {\"email\": \"...\", \"code\": \"123456\"}")
		return
	}

	if err := s.auth.VerifyCode(body.Email, body.Code); err != nil {
		switch {
		case errors.Is(err, auth.ErrTooManyAttempts):
			w.Header().Set("Retry-After", "60")
			writeError(w, http.StatusTooManyRequests, "verify_attempts", "尝试次数过多，请重新获取验证码")
		default:
			writeError(w, http.StatusUnauthorized, "invalid_code", "验证码错误或已过期")
		}
		return
	}
	s.login(w, r, body.Email)
}

// authDevLogin 跳过邮箱验证，用于本地联调；只有 AUTH_DEV_LOGIN=1 时才注册可用响应。
func (s *Server) authDevLogin(w http.ResponseWriter, r *http.Request) {
	if s.auth == nil {
		writeError(w, http.StatusServiceUnavailable, "auth_disabled", "登录能力未启用")
		return
	}
	var body struct {
		Email string `json:"email"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 8<<10)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_argument", "请求体需为 {\"email\": \"...\"}")
		return
	}
	email, err := s.auth.DevLogin(body.Email)
	if err != nil {
		switch {
		case errors.Is(err, auth.ErrDevLoginDisabled):
			writeError(w, http.StatusForbidden, "dev_login_disabled", "未开启开发登录入口")
		case errors.Is(err, auth.ErrInvalidEmail):
			writeError(w, http.StatusBadRequest, "invalid_email", "邮箱格式不正确")
		case errors.Is(err, auth.ErrNotAllowed):
			writeError(w, http.StatusForbidden, "email_not_allowed", "该邮箱不在允许名单内")
		default:
			writeError(w, http.StatusBadRequest, "invalid_argument", "登录失败")
		}
		return
	}
	s.login(w, r, email)
}

func (s *Server) login(w http.ResponseWriter, r *http.Request, email string) {
	uid := s.auth.UID(email)
	completed, claimed, err := s.svc.EnsureAccount(r.Context(), uid, email)
	if err != nil {
		log.Printf("ensure account: %v", err)
		writeError(w, http.StatusServiceUnavailable, "account_unavailable", "账号登记失败，请稍后重试")
		return
	} else if completed {
		log.Printf("[auth] 首个账号 %s 完成认领，接手无主文档 %d 篇", email, claimed)
	}
	if s.quota != nil && s.auth.IsAdmin(email) {
		if err := s.quota.PromoteAdmin(r.Context(), uid); err != nil {
			log.Printf("[auth] 提升管理员失败: %v", err)
		}
	}
	// 本地验证码登录不经过 auth，没有 sid：这类会话不受统一登录的撤销影响。
	s.auth.SetCookie(w, email, "", "")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "email": email, "uid": uid})
}

func (s *Server) authMe(w http.ResponseWriter, r *http.Request) {
	if s.auth == nil {
		writeJSON(w, http.StatusOK, map[string]any{"authenticated": false, "enabled": false, "devLoginEnabled": false})
		return
	}
	user, ok := s.auth.UserFromRequest(r)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{
			"authenticated":   false,
			"enabled":         true,
			"devLoginEnabled": s.auth.DevLoginEnabled,
			"sso":             s.ssoEnabled(),
		})
		return
	}
	if user.AuthUID != "" {
		s.telemetry.TrackOpen(telemetry.Event{
			UID: user.AuthUID, LocalUserID: user.UID, Path: "/", Session: user.SID,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"authenticated":   true,
		"enabled":         true,
		"devLoginEnabled": s.auth.DevLoginEnabled,
		"sso":             s.ssoEnabled(),
		"role":            s.roleOf(r, user.UID),
		"quota":           s.usageOf(r, user.UID),
		"email":           user.Email,
		"uid":             user.UID,
	})
}

// roleOf / usageOf 在装配不完整时返回零值，保证 /auth/me 不会因为配额层出问题而 500。
func (s *Server) roleOf(r *http.Request, uid string) string {
	if s.quota == nil {
		return "member"
	}
	role, err := s.quota.RoleOf(r.Context(), uid)
	if err != nil {
		return "member"
	}
	return role
}

func (s *Server) usageOf(r *http.Request, uid string) any {
	if s.quota == nil {
		return nil
	}
	u, err := s.quota.UsageOf(r.Context(), uid, s.defaultQuota)
	if err != nil {
		return nil
	}
	return u
}

func (s *Server) authLogout(w http.ResponseWriter, r *http.Request) {
	// 先尝试撤销 auth 的主会话（全局退出），再清本站 Cookie。
	// auth 不可达时只记日志，不能因此让用户退不出去。
	if s.auth != nil {
		if user, ok := s.auth.UserFromRequest(r); ok && user.SID != "" {
			ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
			if err := s.auth.RevokeSession(ctx, user.SID); err != nil {
				log.Printf("[auth] revoke session failed: %v", err)
			}
			cancel()
		}
		s.auth.ClearCookie(w)
	}
	w.WriteHeader(http.StatusNoContent)
}

func itoa(n int) string { return strconv.Itoa(n) }

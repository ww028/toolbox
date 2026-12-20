package api

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/ww028/toolbox/backend/internal/auth"
)

// buildAuthService 用环境变量装配一个可用的 auth.Service（guard 指向 stub）。
func buildAuthService(t *testing.T, baseURL string) *auth.Service {
	t.Helper()
	t.Setenv("AUTH_SECRET", "test-secret")
	t.Setenv("AUTH_UID_SALT", "test-salt")
	t.Setenv("AUTH_SSO_BASE_URL", baseURL)
	t.Setenv("AUTH_SP_SECRET", "sp-secret")
	svc, err := auth.NewFromEnv()
	if err != nil || svc == nil {
		t.Fatalf("build auth service: %v", err)
	}
	return svc
}

func introspectJSON(w http.ResponseWriter, status string, valid bool) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{
		"exists": true, "status": status, "sessionValid": valid,
	})
}

// SSO 回调要把 auth 的 sid 写进本站 Cookie，否则无法体检也无法撤销。
func TestSSOCallbackStoresSID(t *testing.T) {
	authSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"email":"sid@example.com","status":"active","sid":"auth-sid"}`))
	}))
	defer authSrv.Close()

	svc := buildAuthService(t, authSrv.URL)
	s := &Server{
		auth:         svc,
		ssoBaseURL:   authSrv.URL,
		ssoPublicURL: "https://auth.allenwei.top",
		spSecret:     "sp-secret",
		spHost:       "tool.allenwei.top",
	}
	state := "st"
	req := httptest.NewRequest(http.MethodGet, "/api/v1/auth/callback?ticket=t&state="+state, nil)
	req.AddCookie(&http.Cookie{
		Name:  ssoStateCookie,
		Value: state + "|" + base64.RawURLEncoding.EncodeToString([]byte("/")),
	})
	rec := httptest.NewRecorder()
	s.authSSOCallback(rec, req)

	if rec.Code != http.StatusFound {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body)
	}
	var value string
	for _, c := range rec.Result().Cookies() {
		if c.Name == "toolbox_session" {
			value = c.Value
		}
	}
	if value == "" {
		t.Fatal("session cookie should be issued")
	}
	user, ok := svc.Parse(value)
	if !ok {
		t.Fatal("issued cookie should parse")
	}
	if user.SID != "auth-sid" || user.Email != "sid@example.com" {
		t.Fatalf("user = %+v", user)
	}
}

// 主会话被撤销后，本站签名 Cookie 仍在也应当被当作未登录。
func TestRevokedSessionIsRejected(t *testing.T) {
	authSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		introspectJSON(w, "active", false)
	}))
	defer authSrv.Close()

	svc := buildAuthService(t, authSrv.URL)
	value, _ := svc.Sign("gone@example.com", "revoked-sid", "")
	req := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	req.AddCookie(&http.Cookie{Name: "toolbox_session", Value: value})
	if _, ok := svc.UserFromRequest(req); ok {
		t.Fatal("revoked session must not resolve a user")
	}
}

// 本地验证码登录的会话没有 sid，不该被 auth 影响。
func TestLocalSessionIgnoresGuard(t *testing.T) {
	var calls int32
	authSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		atomic.AddInt32(&calls, 1)
		introspectJSON(w, "disabled", false)
	}))
	defer authSrv.Close()

	svc := buildAuthService(t, authSrv.URL)
	value, _ := svc.Sign("local@example.com", "", "")
	req := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	req.AddCookie(&http.Cookie{Name: "toolbox_session", Value: value})
	if _, ok := svc.UserFromRequest(req); !ok {
		t.Fatal("local session should stay valid")
	}
	if atomic.LoadInt32(&calls) != 0 {
		t.Fatalf("local session must not hit auth, got %d calls", calls)
	}
}

// 登出要撤销 auth 的主会话，另外两站才会跟着下线。
func TestLogoutRevokesAuthSession(t *testing.T) {
	var revoked atomic.Int32
	authSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/introspect":
			introspectJSON(w, "active", true)
		case "/api/session/revoke":
			var body map[string]string
			_ = json.NewDecoder(r.Body).Decode(&body)
			if body["sid"] != "sid-logout" {
				t.Errorf("revoked sid = %q", body["sid"])
			}
			if r.Header.Get("X-SP-Key") != "sp-secret" {
				t.Error("missing sp key")
			}
			revoked.Add(1)
			_, _ = w.Write([]byte(`{"ok":true}`))
		default:
			t.Errorf("unexpected path %s", r.URL.Path)
		}
	}))
	defer authSrv.Close()

	svc := buildAuthService(t, authSrv.URL)
	s := &Server{auth: svc}
	value, _ := svc.Sign("out@example.com", "sid-logout", "")
	req := httptest.NewRequest(http.MethodPost, "/api/v1/auth/logout", nil)
	req.AddCookie(&http.Cookie{Name: "toolbox_session", Value: value})
	rec := httptest.NewRecorder()
	s.authLogout(rec, req)

	if rec.Code != http.StatusNoContent {
		t.Fatalf("logout status = %d", rec.Code)
	}
	if revoked.Load() != 1 {
		t.Fatalf("revoke calls = %d, want 1", revoked.Load())
	}
}

// auth 不可达时按有效处理：同机部署，它出问题不该把所有人挡在门外。
func TestGuardFailsOpenOnOutage(t *testing.T) {
	authSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	}))
	defer authSrv.Close()

	svc := buildAuthService(t, authSrv.URL)
	value, _ := svc.Sign("outage@example.com", "sid-outage", "")
	req := httptest.NewRequest(http.MethodGet, "/api/v1/auth/me", nil)
	req.AddCookie(&http.Cookie{Name: "toolbox_session", Value: value})
	if _, ok := svc.UserFromRequest(req); !ok {
		t.Fatal("auth outage should fail open")
	}
	_ = context.Background()
}

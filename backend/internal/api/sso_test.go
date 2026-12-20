package api

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/ww028/toolbox/backend/internal/auth"
)

func TestSSOEnabled(t *testing.T) {
	if (&Server{}).ssoEnabled() {
		t.Fatal("empty server should have sso disabled")
	}
	s := &Server{auth: &auth.Service{}, ssoBaseURL: "b", ssoPublicURL: "p", spSecret: "s", spHost: "h"}
	if !s.ssoEnabled() {
		t.Fatal("fully configured server should enable sso")
	}
}

func TestSSOStartRedirectsToAuth(t *testing.T) {
	s := &Server{
		auth:         &auth.Service{},
		ssoBaseURL:   "http://127.0.0.1:8095",
		ssoPublicURL: "https://auth.allenwei.top",
		spSecret:     "sp",
		spHost:       "tool.allenwei.top",
		appBaseURL:   "https://tool.allenwei.top",
	}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/auth/sso?next=%2Ftools", nil)
	rec := httptest.NewRecorder()
	s.authSSOStart(rec, req)

	if rec.Code != http.StatusFound {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body)
	}
	loc := rec.Header().Get("Location")
	if !strings.HasPrefix(loc, "https://auth.allenwei.top/login?") ||
		!strings.Contains(loc, "redirect=https%3A%2F%2Ftool.allenwei.top%2Fapi%2Fv1%2Fauth%2Fcallback") {
		t.Fatalf("unexpected location %q", loc)
	}
	var hasState bool
	for _, c := range rec.Result().Cookies() {
		if c.Name == ssoStateCookie && c.Value != "" {
			hasState = true
		}
	}
	if !hasState {
		t.Fatal("state cookie should be set")
	}
}

func TestSSOCallbackRejectsMissingState(t *testing.T) {
	s := &Server{auth: &auth.Service{}, ssoBaseURL: "b", ssoPublicURL: "p", spSecret: "s", spHost: "h"}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/auth/callback?ticket=x&state=y", nil)
	rec := httptest.NewRecorder()
	s.authSSOCallback(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400", rec.Code)
	}
}

// 白名单之外的邮箱即使拿到合法 ticket，也不能签本站会话。
func TestSSOCallbackRejectsEmailOutsideAllowlist(t *testing.T) {
	t.Setenv("AUTH_SECRET", "test-secret")
	t.Setenv("AUTH_UID_SALT", "test-salt")
	t.Setenv("AUTH_ALLOWED_EMAILS", "ok@example.com")
	svc, err := auth.NewFromEnv()
	if err != nil || svc == nil {
		t.Fatalf("build auth service: %v", err)
	}

	authSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"email":"blocked@example.com","status":"active"}`))
	}))
	defer authSrv.Close()

	s := &Server{
		auth:         svc,
		ssoBaseURL:   authSrv.URL,
		ssoPublicURL: "https://auth.allenwei.top",
		spSecret:     "sp",
		spHost:       "tool.allenwei.top",
	}
	state := "state-1"
	req := httptest.NewRequest(http.MethodGet, "/api/v1/auth/callback?ticket=t&state="+state, nil)
	req.AddCookie(&http.Cookie{
		Name:  ssoStateCookie,
		Value: state + "|" + base64.RawURLEncoding.EncodeToString([]byte("/")),
	})
	rec := httptest.NewRecorder()
	s.authSSOCallback(rec, req)

	if rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403, body = %s", rec.Code, rec.Body)
	}
	for _, c := range rec.Result().Cookies() {
		if c.Name == "toolbox_session" && c.Value != "" {
			t.Fatal("must not issue session for a non-allowlisted email")
		}
	}
}

func TestConsumeTicket(t *testing.T) {
	authSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/consume" || r.Header.Get("X-SP-Key") != "sp" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		var body map[string]string
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body["ticket"] != "good" || body["host"] != "tool.allenwei.top" {
			http.Error(w, "bad ticket", http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"email":"A@Example.com","status":"active"}`))
	}))
	defer authSrv.Close()

	s := &Server{ssoBaseURL: authSrv.URL, spSecret: "sp", spHost: "tool.allenwei.top"}
	email, _, sid, err := s.consumeTicket(context.Background(), "good")
	if err != nil || email != "a@example.com" {
		t.Fatalf("consume: email=%q err=%v", email, err)
	}
	if sid != "" {
		t.Fatalf("sid = %q, want empty when auth does not return one", sid)
	}
}

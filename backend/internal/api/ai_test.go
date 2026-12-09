package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestBuildAIUnitUserMessage(t *testing.T) {
	units := []aiUnit{{Text: "何陋之有？"}, {Text: "山不在高，有仙则名。"}}
	got := buildAIUnitUserMessage("文言选读", units)
	want := "【书名】文言选读\n【待译单元】\n【单元1】\n何陋之有？\n\n【单元2】\n山不在高，有仙则名。"
	if got != want {
		t.Fatalf("user message mismatch:\n got %q\nwant %q", got, want)
	}
}

func TestMapUpstreamError(t *testing.T) {
	cases := []struct {
		status int
		code   string
	}{
		{http.StatusUnauthorized, "ai_unauthorized"},
		{http.StatusForbidden, "ai_unauthorized"},
		{http.StatusTooManyRequests, "ai_rate_limited"},
		{http.StatusGatewayTimeout, "ai_timeout"},
		{http.StatusInternalServerError, "ai_upstream_error"},
	}
	for _, item := range cases {
		code, message := mapUpstreamError(item.status)
		if code != item.code {
			t.Errorf("status %d: got code %q, want %q", item.status, code, item.code)
		}
		if message == "" {
			t.Errorf("status %d: empty message", item.status)
		}
	}
}

func TestAILimiterRateAndConcurrency(t *testing.T) {
	limiter := newAILimiter(2, time.Minute)

	release, _, ok := limiter.acquire("user|ip")
	if !ok {
		t.Fatal("first request should pass")
	}
	if _, retry, allowed := limiter.acquire("user|ip"); allowed || retry <= 0 {
		t.Fatalf("concurrent request should be rejected with retry, got allowed=%v retry=%d", allowed, retry)
	}
	release()

	releaseSecond, _, ok := limiter.acquire("user|ip")
	if !ok {
		t.Fatal("second sequential request should pass")
	}
	releaseSecond()

	if _, retry, allowed := limiter.acquire("user|ip"); allowed || retry <= 0 {
		t.Fatalf("third request in window should be rate limited, got allowed=%v retry=%d", allowed, retry)
	}

	if _, _, allowed := limiter.acquire("other|ip"); !allowed {
		t.Fatal("different key should not share the limit")
	}
}

func TestNewAIConfigFromEnv(t *testing.T) {
	t.Setenv("SILICONFLOW_API_KEY", "")
	t.Setenv("SILICONFLOW_BASE_URL", "")
	t.Setenv("SILICONFLOW_MODEL", "")
	t.Setenv("SILICONFLOW_MODEL_TRANSLATE", "")
	t.Setenv("SILICONFLOW_MODEL_CHECKLIST", "")
	t.Setenv("AI_TIMEOUT_SECONDS", "")

	cfg := NewAIConfigFromEnv()
	if cfg.Enabled {
		t.Fatal("config without key must be disabled")
	}
	if cfg.BaseURL != "https://api.siliconflow.cn/v1" {
		t.Fatalf("unexpected default base url: %s", cfg.BaseURL)
	}
	if cfg.RecipientHost != "api.siliconflow.cn" {
		t.Fatalf("unexpected recipient host: %s", cfg.RecipientHost)
	}
	if cfg.Timeout != 120*time.Second {
		t.Fatalf("unexpected default timeout: %s", cfg.Timeout)
	}

	t.Setenv("SILICONFLOW_API_KEY", "test-key")
	t.Setenv("SILICONFLOW_MODEL", "test-model")
	cfg = NewAIConfigFromEnv()
	if !cfg.Enabled {
		t.Fatal("config with key should be enabled")
	}
	wenyan, ok := cfg.profile(AIProfileWenyan)
	if !ok || wenyan.Model != "test-model" {
		t.Fatalf("unexpected wenyan profile: %+v", wenyan)
	}
	if wenyan.PromptVersion == "" || wenyan.ServiceID == "" || wenyan.Prompt == "" {
		t.Fatal("wenyan prompt version, prompt and service id must be set")
	}
	translate, ok := cfg.profile(AIProfileTranslate)
	if !ok {
		t.Fatal("translate profile must exist")
	}
	// 未单独配置翻译模型时沿用文言模式模型，但提示词与版本必须不同
	if translate.Model != "test-model" {
		t.Fatalf("translate model should fall back to default, got %s", translate.Model)
	}
	if translate.PromptVersion == wenyan.PromptVersion || translate.ServiceID == wenyan.ServiceID {
		t.Fatal("profiles must have isolated prompt version and service id")
	}
	if translate.Prompt == "" || translate.Prompt == wenyan.Prompt {
		t.Fatal("translate profile must use its own prompt")
	}

	t.Setenv("SILICONFLOW_MODEL_TRANSLATE", "translate-model")
	cfg = NewAIConfigFromEnv()
	translate, _ = cfg.profile(AIProfileTranslate)
	if translate.Model != "translate-model" {
		t.Fatalf("unexpected translate model: %s", translate.Model)
	}

	t.Setenv("SILICONFLOW_MODEL_CHECKLIST", "checklist-model")
	cfg = NewAIConfigFromEnv()
	checklist, ok := cfg.profile(AIProfileChecklist)
	if !ok || checklist.Model != "checklist-model" {
		t.Fatalf("unexpected checklist profile: %+v", checklist)
	}
	if checklist.Prompt == "" || checklist.PromptVersion == "" || checklist.ServiceID == "" {
		t.Fatal("checklist prompt, version and service id must be set")
	}
}

func TestAIProfileSelection(t *testing.T) {
	cfg := NewAIConfigFromEnv()
	if _, ok := cfg.profile(""); !ok {
		t.Fatal("empty profile should fall back to default")
	}
	profile, ok := cfg.profile(AIProfileWenyan)
	if !ok || profile.Name != AIProfileWenyan {
		t.Fatalf("unexpected default profile: %+v", profile)
	}
	if _, ok := cfg.profile("unknown"); ok {
		t.Fatal("unknown profile must be rejected")
	}
	if _, ok := (*AIConfig)(nil).profile(AIProfileWenyan); ok {
		t.Fatal("nil config must not resolve profile")
	}
}

func TestAIConfigResponseExposesProfiles(t *testing.T) {
	t.Setenv("SILICONFLOW_API_KEY", "test-key")
	t.Setenv("SILICONFLOW_MODEL", "wenyan-model")
	t.Setenv("SILICONFLOW_MODEL_TRANSLATE", "translate-model")
	server := &Server{ai: NewAIConfigFromEnv()}

	rec := httptest.NewRecorder()
	server.aiConfig(rec, httptest.NewRequest(http.MethodGet, "/api/v1/ai/config", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("unexpected status: %d", rec.Code)
	}
	var body struct {
		Enabled  bool `json:"enabled"`
		Profiles map[string]struct {
			Model         string `json:"model"`
			PromptVersion string `json:"promptVersion"`
			ServiceID     string `json:"serviceId"`
		} `json:"profiles"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("invalid json: %v", err)
	}
	if !body.Enabled {
		t.Fatal("config with key must be enabled")
	}
	wenyan, ok := body.Profiles[AIProfileWenyan]
	if !ok || wenyan.Model != "wenyan-model" || wenyan.PromptVersion == "" || wenyan.ServiceID == "" {
		t.Fatalf("unexpected wenyan profile: %+v", wenyan)
	}
	translate, ok := body.Profiles[AIProfileTranslate]
	if !ok || translate.Model != "translate-model" || translate.ServiceID == wenyan.ServiceID {
		t.Fatalf("unexpected translate profile: %+v", translate)
	}
	checklist, ok := body.Profiles[AIProfileChecklist]
	if !ok || checklist.PromptVersion == "" || checklist.ServiceID == "" {
		t.Fatalf("unexpected checklist profile: %+v", checklist)
	}
}

func TestAIReadingRejectsUnknownProfile(t *testing.T) {
	t.Setenv("SILICONFLOW_API_KEY", "test-key")
	server := &Server{ai: NewAIConfigFromEnv()}

	body := `{"profile":"unknown","bookTitle":"T","units":[{"text":"Hello."}]}`
	req := httptest.NewRequest(http.MethodPost, "/api/v1/ai/reading", strings.NewReader(body))
	rec := httptest.NewRecorder()
	server.aiReading(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("unknown profile should be rejected, got %d: %s", rec.Code, rec.Body.String())
	}
}

func TestAIChecklistRejectsEmptyText(t *testing.T) {
	t.Setenv("SILICONFLOW_API_KEY", "test-key")
	server := &Server{ai: NewAIConfigFromEnv()}

	req := httptest.NewRequest(http.MethodPost, "/api/v1/ai/checklist", strings.NewReader(`{"text":"   "}`))
	rec := httptest.NewRecorder()
	server.aiChecklist(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("empty text should be rejected, got %d: %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), "invalid_argument") {
		t.Fatalf("unexpected error body: %s", rec.Body.String())
	}
}

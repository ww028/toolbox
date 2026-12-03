package api

import (
	"net/http"
	"testing"
	"time"
)

func TestBuildAIUnitUserMessage(t *testing.T) {
	units := []aiUnit{{Text: "何陋之有？"}, {Text: "山不在高，有仙则名。"}}
	got := buildAIUnitUserMessage("文言选读", "前文", units, "谈笑有鸿儒", "后文")
	want := "【书名】文言选读\n【上文】\n前文\n【待译单元】\n【单元1】\n何陋之有？\n\n【单元2】\n山不在高，有仙则名。\n【本页结束处】\n谈笑有鸿儒\n【下文】\n后文"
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
	if cfg.Model != "test-model" {
		t.Fatalf("unexpected model: %s", cfg.Model)
	}
	if cfg.PromptVersion == "" || cfg.ServiceID == "" {
		t.Fatal("prompt version and service id must be set")
	}
}

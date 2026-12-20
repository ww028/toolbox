package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestToolAIKeyOverrideFallsBackToEnv(t *testing.T) {
	cfg := &AIConfig{APIKey: "env-tool-key", RecipientHost: "api.siliconflow.cn"}
	if cfg.ServerKey() != "env-tool-key" || !cfg.serverKeyEnabled() {
		t.Fatalf("initial key = %q", cfg.ServerKey())
	}
	var body string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/ai-keys" || r.URL.Query().Get("project") != "tool" {
			t.Errorf("unexpected url %s", r.URL.String())
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(body))
	}))
	defer srv.Close()

	body = `{"ok":true,"data":{"keys":{"SILICONFLOW_API_KEY":"admin-tool-key"}}}`
	if err := syncToolAIKeyOnce(context.Background(), srv.Client(), cfg, srv.URL+"/api/v1/ai-keys?project=tool", "k"); err != nil {
		t.Fatalf("sync: %v", err)
	}
	if cfg.ServerKey() != "admin-tool-key" || !cfg.serverKeyEnabled() {
		t.Fatalf("override key = %q", cfg.ServerKey())
	}

	body = `{"ok":true,"data":{"keys":{}}}`
	if err := syncToolAIKeyOnce(context.Background(), srv.Client(), cfg, srv.URL+"/api/v1/ai-keys?project=tool", "k"); err != nil {
		t.Fatalf("sync clear: %v", err)
	}
	if cfg.ServerKey() != "env-tool-key" {
		t.Fatalf("fallback key = %q", cfg.ServerKey())
	}
}

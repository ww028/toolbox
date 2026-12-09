package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/ww028/toolbox/backend/internal/auth"
	"github.com/ww028/toolbox/backend/internal/store"
)

type memUserAIKeyStore struct {
	record *store.UserAIKey
}

func (m *memUserAIKeyStore) GetUserAIKey(context.Context, string) (*store.UserAIKey, error) {
	return m.record, nil
}

func (m *memUserAIKeyStore) SetUserAIKey(_ context.Context, _ string, ciphertext, nonce string) error {
	m.record = &store.UserAIKey{Ciphertext: ciphertext, Nonce: nonce}
	return nil
}

func (m *memUserAIKeyStore) DeleteUserAIKey(context.Context, string) error {
	m.record = nil
	return nil
}

func withUser(r *http.Request, uid string) *http.Request {
	return r.WithContext(context.WithValue(r.Context(), userCtxKey{}, auth.User{UID: uid, Email: uid + "@example.com"}))
}

func TestAIKeyCipherRoundTrip(t *testing.T) {
	cipher := newAIKeyCipher("test-secret-0123456789")
	if cipher == nil {
		t.Fatal("cipher should be created")
	}
	sealed, nonce, err := cipher.encrypt("u1", "sk-user")
	if err != nil {
		t.Fatalf("encrypt: %v", err)
	}
	got, err := cipher.decrypt("u1", sealed, nonce)
	if err != nil || got != "sk-user" {
		t.Fatalf("decrypt got %q err %v", got, err)
	}
	if _, err := cipher.decrypt("u2", sealed, nonce); err == nil {
		t.Fatal("ciphertext should be bound to uid")
	}
	if _, err := newAIKeyCipher("other-secret-0123456789").decrypt("u1", sealed, nonce); err == nil {
		t.Fatal("different secret must not decrypt")
	}
	if newAIKeyCipher("") != nil {
		t.Fatal("empty secret must disable personal key")
	}
	if newAIKeyCipher("short") != nil {
		t.Fatal("too-short secret must disable personal key")
	}
}

func TestResolveAIKeyPrefersUserKey(t *testing.T) {
	cipher := newAIKeyCipher("test-secret-0123456789")
	sealed, nonce, err := cipher.encrypt("u1", "sk-user")
	if err != nil {
		t.Fatalf("encrypt: %v", err)
	}
	server := &Server{
		ai:     &AIConfig{APIKey: "sk-server", Enabled: true, userKeyCipher: cipher},
		aiKeys: &memUserAIKeyStore{record: &store.UserAIKey{Ciphertext: sealed, Nonce: nonce}},
	}
	request := withUser(httptest.NewRequest(http.MethodPost, "/", nil), "u1")
	if key, source, ok := server.resolveAIKey(request); !ok || key != "sk-user" || source != aiKeyUser {
		t.Fatalf("user key should win, got %q source=%s ok=%v", key, source, ok)
	}

	server.aiKeys = &memUserAIKeyStore{}
	if key, source, ok := server.resolveAIKey(request); !ok || key != "sk-server" || source != aiKeyServer {
		t.Fatalf("missing user key should fall back to server key, got %q source=%s ok=%v", key, source, ok)
	}

	server.aiKeys = &memUserAIKeyStore{record: &store.UserAIKey{Ciphertext: "bad", Nonce: "bad"}}
	if key, source, ok := server.resolveAIKey(request); !ok || key != "sk-server" || source != aiKeyServerFallback {
		t.Fatalf("broken user key should fall back to server key, got %q source=%s ok=%v", key, source, ok)
	}

	server.ai = &AIConfig{userKeyCipher: cipher}
	server.aiKeys = &memUserAIKeyStore{}
	if _, _, ok := server.resolveAIKey(request); ok {
		t.Fatal("no user key and no server key should be unavailable")
	}
}

func TestAIUpstreamMessage(t *testing.T) {
	cases := []struct {
		status  int
		source  aiKeySource
		code    string
		keyword string
	}{
		{http.StatusUnauthorized, aiKeyUser, "ai_unauthorized", "个人 Key"},
		{http.StatusUnauthorized, aiKeyServer, "ai_unauthorized", "服务端 Key"},
		{http.StatusUnauthorized, aiKeyServerFallback, "ai_unauthorized", "无法解密"},
		{http.StatusForbidden, aiKeyUser, "ai_forbidden", "无权"},
		{http.StatusTooManyRequests, aiKeyUser, "ai_rate_limited", "频繁"},
	}
	for _, item := range cases {
		code, message := aiUpstreamMessage(item.status, item.source)
		if code != item.code || !strings.Contains(message, item.keyword) {
			t.Errorf("status %d source %s: got %q %q", item.status, item.source, code, message)
		}
	}
}

func TestPutAndDeleteAIKey(t *testing.T) {
	cipher := newAIKeyCipher("test-secret-0123456789")
	keys := &memUserAIKeyStore{}
	server := &Server{ai: &AIConfig{userKeyCipher: cipher}, aiKeys: keys}

	put := withUser(httptest.NewRequest(http.MethodPut, "/api/v1/ai/key", strings.NewReader(`{"key":" sk-user "}`)), "u1")
	recorder := httptest.NewRecorder()
	server.putAIKey(recorder, put)
	if recorder.Code != http.StatusOK {
		t.Fatalf("put status %d body %s", recorder.Code, recorder.Body.String())
	}
	if strings.Contains(recorder.Body.String(), "sk-user") {
		t.Fatal("response must not echo the key")
	}
	var payload map[string]any
	if err := json.Unmarshal(recorder.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if payload["userKeySet"] != true {
		t.Fatalf("unexpected response %v", payload)
	}
	if keys.record == nil {
		t.Fatal("key record should be stored")
	}
	if got, err := cipher.decrypt("u1", keys.record.Ciphertext, keys.record.Nonce); err != nil || got != "sk-user" {
		t.Fatalf("stored key got %q err %v", got, err)
	}

	del := withUser(httptest.NewRequest(http.MethodDelete, "/api/v1/ai/key", nil), "u1")
	recorder = httptest.NewRecorder()
	server.deleteAIKey(recorder, del)
	if recorder.Code != http.StatusOK || keys.record != nil {
		t.Fatalf("delete status %d record %v", recorder.Code, keys.record)
	}

	disabled := &Server{ai: &AIConfig{}, aiKeys: keys}
	recorder = httptest.NewRecorder()
	disabled.putAIKey(recorder, withUser(httptest.NewRequest(http.MethodPut, "/api/v1/ai/key", strings.NewReader(`{"key":"x"}`)), "u1"))
	if recorder.Code != http.StatusServiceUnavailable {
		t.Fatalf("disabled status %d", recorder.Code)
	}
}

func TestAIConfigExposesUserKeyState(t *testing.T) {
	keys := &memUserAIKeyStore{record: &store.UserAIKey{Ciphertext: "c", Nonce: "n"}}
	server := &Server{
		ai: &AIConfig{
			userKeyCipher: newAIKeyCipher("test-secret-0123456789"),
			Profiles: map[string]aiPromptProfile{
				aiDefaultProfile: {Model: "test-model", PromptVersion: "v1"},
			},
		},
		aiKeys: keys,
	}
	recorder := httptest.NewRecorder()
	server.aiConfig(recorder, withUser(httptest.NewRequest(http.MethodGet, "/api/v1/ai/config", nil), "u1"))
	if recorder.Code != http.StatusOK {
		t.Fatalf("config status %d", recorder.Code)
	}
	var payload map[string]any
	if err := json.Unmarshal(recorder.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode config: %v", err)
	}
	if payload["userKeyEnabled"] != true || payload["userKeySet"] != true || payload["enabled"] != true {
		t.Fatalf("unexpected config %v", payload)
	}
	if _, exists := payload["apiKey"]; exists {
		t.Fatal("config must not expose an apiKey field")
	}
}

package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

func aiKeySyncEndpoint() (endpoint, projectKey string) {
	key := strings.TrimSpace(os.Getenv("ADMIN_PROJECT_KEY"))
	if key == "" {
		return "", ""
	}
	return adminBaseURL() + "/api/v1/ai-keys?project=tool", key
}

// ServerKey 返回当前生效的服务端 AI Key：后台下发优先，其次 env 的 APIKey。
func (c *AIConfig) ServerKey() string {
	if c == nil {
		return ""
	}
	if v, ok := c.dynamicAPIKey.Load().(string); ok {
		if key := strings.TrimSpace(v); key != "" {
			return key
		}
	}
	return strings.TrimSpace(c.APIKey)
}

func (c *AIConfig) serverKeyEnabled() bool {
	return c != nil && c.ServerKey() != "" && c.RecipientHost != ""
}

func (c *AIConfig) setServerKey(key string) {
	c.dynamicAPIKey.Store(strings.TrimSpace(key))
}

type aiKeysEnvelope struct {
	OK   bool `json:"ok"`
	Data struct {
		Keys map[string]string `json:"keys"`
	} `json:"data"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error"`
}

func fetchToolAIKeys(ctx context.Context, client *http.Client, endpoint, projectKey string) (map[string]string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("X-Project-Key", projectKey)
	req.Header.Set("Accept", "application/json")
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("admin ai-keys status=%d", resp.StatusCode)
	}
	var env aiKeysEnvelope
	if err := json.Unmarshal(raw, &env); err != nil {
		return nil, fmt.Errorf("decode ai-keys: %w", err)
	}
	if !env.OK {
		msg := "admin ai-keys rejected"
		if env.Error != nil && env.Error.Message != "" {
			msg = env.Error.Message
		}
		return nil, fmt.Errorf("%s", msg)
	}
	if env.Data.Keys == nil {
		return map[string]string{}, nil
	}
	return env.Data.Keys, nil
}

// applyServerAIKey 更新服务端兜底 Key；后台未配置或已清除时清空覆盖，回退 env。
func (c *AIConfig) applyServerAIKey(keys map[string]string) bool {
	old := c.ServerKey()
	c.setServerKey(keys["SILICONFLOW_API_KEY"])
	return c.ServerKey() != old
}

func syncToolAIKeyOnce(ctx context.Context, client *http.Client, cfg *AIConfig, endpoint, projectKey string) error {
	keys, err := fetchToolAIKeys(ctx, client, endpoint, projectKey)
	if err != nil {
		return err
	}
	if cfg.applyServerAIKey(keys) {
		log.Printf("[ai-keys] synced from admin (project=tool)")
	}
	return nil
}

// StartAIKeySync 启动时拉取一次后台配置的 AI 密钥，之后每 30 秒刷新。
func StartAIKeySync(ctx context.Context, cfg *AIConfig) {
	if cfg == nil {
		return
	}
	endpoint, projectKey := aiKeySyncEndpoint()
	if endpoint == "" {
		return
	}
	client := &http.Client{Timeout: 4 * time.Second}
	initCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
	if err := syncToolAIKeyOnce(initCtx, client, cfg, endpoint, projectKey); err != nil {
		log.Printf("[ai-keys] initial sync failed, keeping env key: %v", err)
	} else {
		log.Printf("[ai-keys] initial sync ok")
	}
	cancel()

	interval := 30 * time.Second
	if v, err := time.ParseDuration(strings.TrimSpace(os.Getenv("ADMIN_AI_KEY_SYNC_SECONDS")) + "s"); err == nil && v > 0 {
		interval = v
	}
	go func() {
		t := time.NewTicker(interval)
		defer t.Stop()
		failing := false
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				runCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
				err := syncToolAIKeyOnce(runCtx, client, cfg, endpoint, projectKey)
				cancel()
				if err != nil {
					if !failing {
						log.Printf("[ai-keys] sync failed, keeping current key: %v", err)
					}
					failing = true
					continue
				}
				failing = false
			}
		}
	}()
}

// adminBaseURL 从 ADMIN_INGEST_URL 中取 scheme://host；该变量通常带 /api/v1/ingest/events 路径。
func adminBaseURL() string {
	raw := strings.TrimSpace(os.Getenv("ADMIN_INGEST_URL"))
	if raw == "" {
		return "http://127.0.0.1:8097"
	}
	if u, err := url.Parse(raw); err == nil && u.Scheme != "" && u.Host != "" {
		return u.Scheme + "://" + u.Host
	}
	return strings.TrimRight(raw, "/")
}

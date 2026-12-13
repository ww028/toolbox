package auth

// 会话体检：本站签名 Cookie 里的 sid 指向 auth 的一次登录。
//
// 签名只证明「这张 Cookie 是本服务签的」，不证明「这次登录还有效」。要想在
// 账号被禁用、或用户从别的站点退出时跟着下线，就得拿 sid 去问 auth。

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"
)

const (
	// 有效判定缓存 40 秒：撤销最多晚这么久生效，换来的是一次会话只多一次回环调用。
	defaultGuardTTL = 40 * time.Second
	// 失效判定只缓存 5 秒，auth 恢复后用户能马上回来。
	deadGuardTTL = 5 * time.Second
	guardTimeout = 3 * time.Second
	guardMaxKeys = 1024
)

type guardEntry struct {
	valid   bool
	expires time.Time
}

type sessionGuard struct {
	baseURL string
	spKey   string
	ttl     time.Duration
	http    *http.Client

	mu    sync.Mutex
	cache map[string]guardEntry
}

// newSessionGuard 装配体检客户端；参数不全返回 nil，表示不做体检。
func newSessionGuard(baseURL, spKey string, ttl time.Duration) *sessionGuard {
	baseURL = strings.TrimRight(strings.TrimSpace(baseURL), "/")
	spKey = strings.TrimSpace(spKey)
	if baseURL == "" || spKey == "" {
		return nil
	}
	if ttl <= 0 {
		ttl = defaultGuardTTL
	}
	return &sessionGuard{
		baseURL: baseURL,
		spKey:   spKey,
		ttl:     ttl,
		http:    &http.Client{Timeout: guardTimeout},
		cache:   map[string]guardEntry{},
	}
}

// Valid 判断这次登录是否仍然有效。
//
// 没有 sid 的会话（本地验证码登录签发的）直接放行：它们不来自 auth，没有
// 可撤销的句柄。判定失败时按有效处理——auth 与本站同机，它出问题不该把
// 所有人挡在门外，代价是这段时间里撤销不生效。
func (g *sessionGuard) Valid(ctx context.Context, email, sid string) bool {
	if g == nil || sid == "" || email == "" {
		return true
	}
	now := time.Now()
	g.mu.Lock()
	if e, ok := g.cache[sid]; ok && now.Before(e.expires) {
		g.mu.Unlock()
		return e.valid
	}
	g.mu.Unlock()

	valid, err := g.introspect(ctx, email, sid)
	if err != nil {
		log.Printf("[auth] introspect %s failed: %v (treated as valid)", email, err)
		return true
	}
	ttl := g.ttl
	if !valid {
		ttl = deadGuardTTL
	}
	g.mu.Lock()
	if len(g.cache) >= guardMaxKeys {
		for k, e := range g.cache {
			if now.After(e.expires) {
				delete(g.cache, k)
			}
		}
	}
	g.cache[sid] = guardEntry{valid: valid, expires: now.Add(ttl)}
	g.mu.Unlock()
	return valid
}

func (g *sessionGuard) introspect(ctx context.Context, email, sid string) (bool, error) {
	var out struct {
		Exists       bool   `json:"exists"`
		Status       string `json:"status"`
		SessionValid *bool  `json:"sessionValid"`
	}
	if err := g.post(ctx, "/api/introspect", map[string]string{"email": email, "sid": sid}, &out); err != nil {
		return false, err
	}
	if !out.Exists || out.Status != "active" {
		return false, nil
	}
	if out.SessionValid != nil && !*out.SessionValid {
		return false, nil
	}
	return true, nil
}

// Revoke 撤销主会话，登出时调用，让另外两个站点跟着下线。
// 失败只记日志：auth 不可达不该妨碍用户退出本站。
func (g *sessionGuard) Revoke(ctx context.Context, sid string) error {
	if g == nil || sid == "" {
		return nil
	}
	if err := g.post(ctx, "/api/session/revoke", map[string]string{"sid": sid}, nil); err != nil {
		return err
	}
	g.mu.Lock()
	delete(g.cache, sid)
	g.mu.Unlock()
	return nil
}

func (g *sessionGuard) post(ctx context.Context, path string, body any, out any) error {
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, g.baseURL+path, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-SP-Key", g.spKey)
	resp, err := g.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("%s: status %d", path, resp.StatusCode)
	}
	if out == nil {
		return nil
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 8<<10)).Decode(out)
}

// RevokeSession 撤销 auth 的主会话，供登出时调用。
// 未启用 SSO 或没有 sid 时是空操作。
func (s *Service) RevokeSession(ctx context.Context, sid string) error {
	if s == nil {
		return nil
	}
	return s.guard.Revoke(ctx, sid)
}

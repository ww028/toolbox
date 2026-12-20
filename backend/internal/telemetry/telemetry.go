// Package telemetry sends lightweight product events to allenwei-admin.
//
// 设计：非阻塞队列 + 2 秒批量发送；密钥只从服务端 env 读取，失败只打日志，
// 任何情况下都不影响业务请求。project_open 按「每用户每天一次」在进程内节流。
package telemetry

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

const defaultIngestURL = "http://127.0.0.1:8097/api/v1/ingest/events"

var cst = time.FixedZone("CST", 8*3600)

// Event 是单个产品事件；Event 必须是 admin 白名单内的事件名。
type Event struct {
	Event       string
	UID         string
	AnonID      string
	LocalUserID string
	Path        string
	Session     string
	Meta        map[string]any
}

// Client 是某个项目的上报客户端；nil 表示未配置密钥（禁用）。
type Client struct {
	endpoint string
	key      string
	project  string
	http     *http.Client
	events   chan wireEvent

	mu      sync.Mutex
	openDay map[string]string
}

type wireEvent struct {
	EventID     string         `json:"event_id"`
	UID         string         `json:"uid,omitempty"`
	AnonID      string         `json:"anon_id,omitempty"`
	LocalUserID string         `json:"local_user_id,omitempty"`
	Event       string         `json:"event"`
	Path        string         `json:"path,omitempty"`
	OccurredAt  string         `json:"occurred_at"`
	Session     string         `json:"session,omitempty"`
	Meta        map[string]any `json:"meta,omitempty"`
}

// FromEnv 从 ADMIN_INGEST_URL（可省略，默认本机 admin）与 keyEnv 指定的环境变量构建。
func FromEnv(project, keyEnv string) *Client {
	endpoint := strings.TrimSpace(os.Getenv("ADMIN_INGEST_URL"))
	if endpoint == "" {
		endpoint = defaultIngestURL
	}
	return New(project, endpoint, os.Getenv(keyEnv))
}

// New 装配客户端；key 为空时返回 nil（禁用上报，调用方无需判断）。
func New(project, endpoint, key string) *Client {
	key = strings.TrimSpace(key)
	endpoint = strings.TrimSpace(endpoint)
	if key == "" || endpoint == "" {
		return nil
	}
	c := &Client{
		endpoint: endpoint,
		key:      key,
		project:  project,
		http:     &http.Client{Timeout: 4 * time.Second},
		events:   make(chan wireEvent, 256),
		openDay:  map[string]string{},
	}
	go c.loop()
	return c
}

func (c *Client) loop() {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	batch := make([]wireEvent, 0, 32)
	flush := func() {
		if len(batch) == 0 {
			return
		}
		payload, err := json.Marshal(map[string]any{"events": batch})
		if err != nil {
			batch = batch[:0]
			return
		}
		ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
		defer cancel()
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.endpoint, bytes.NewReader(payload))
		if err != nil {
			log.Printf("[telemetry] %s build request: %v", c.project, err)
			batch = batch[:0]
			return
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Project-Key", c.key)
		resp, err := c.http.Do(req)
		if err != nil {
			log.Printf("[telemetry] %s send failed: %v", c.project, err)
			batch = batch[:0]
			return
		}
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
		_ = resp.Body.Close()
		if resp.StatusCode != http.StatusAccepted {
			log.Printf("[telemetry] %s ingest status %d", c.project, resp.StatusCode)
		}
		batch = batch[:0]
	}
	for {
		select {
		case ev := <-c.events:
			batch = append(batch, ev)
			if len(batch) >= 32 {
				flush()
			}
		case <-ticker.C:
			flush()
		}
	}
}

// Track 入队一条事件；队列满时丢弃，绝不阻塞业务。
func (c *Client) Track(ev Event) {
	if c == nil || ev.Event == "" || (ev.UID == "" && ev.AnonID == "") {
		return
	}
	id := make([]byte, 16)
	if _, err := rand.Read(id); err != nil {
		return
	}
	wire := wireEvent{
		EventID:     hex.EncodeToString(id),
		UID:         ev.UID,
		AnonID:      ev.AnonID,
		LocalUserID: ev.LocalUserID,
		Event:       ev.Event,
		Path:        ev.Path,
		OccurredAt:  time.Now().UTC().Format(time.RFC3339),
		Session:     ev.Session,
		Meta:        ev.Meta,
	}
	select {
	case c.events <- wire:
	default:
		log.Printf("[telemetry] %s queue full, dropped %s", c.project, ev.Event)
	}
}

// TrackOpen 上报 project_open；同一用户（或匿名标识）同一天只发一次。
func (c *Client) TrackOpen(ev Event) {
	if c == nil {
		return
	}
	who := ev.UID
	if who == "" {
		if ev.AnonID == "" {
			return
		}
		who = "anon:" + ev.AnonID
	}
	day := time.Now().In(cst).Format("2006-01-02")
	c.mu.Lock()
	if c.openDay[who] == day {
		c.mu.Unlock()
		return
	}
	if len(c.openDay) > 4096 {
		for k, v := range c.openDay {
			if v != day {
				delete(c.openDay, k)
			}
		}
	}
	c.openDay[who] = day
	c.mu.Unlock()
	ev.Event = "project_open"
	c.Track(ev)
}

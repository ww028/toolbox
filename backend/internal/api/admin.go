package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strings"

	"github.com/ww028/toolbox/backend/internal/store"
)

// 单账号配额的可调范围。上限留得宽，真正的天花板是磁盘水位告警。
const (
	minQuotaMB = 1
	maxQuotaMB = 10240
)

// requireAdmin 在 requireAuth 之上再查一次 role；角色存在库里，改完立即生效，
// 不用等 30 天的会话过期。
func (s *Server) requireAdmin(next http.HandlerFunc) http.HandlerFunc {
	return s.requireAuth(func(w http.ResponseWriter, r *http.Request) {
		if s.quota == nil {
			writeError(w, http.StatusServiceUnavailable, "quota_disabled", "配额存储未装配")
			return
		}
		role, err := s.quota.RoleOf(r.Context(), ownerOf(r))
		if err != nil {
			writeServerError(w, err)
			return
		}
		if role != "admin" {
			writeError(w, http.StatusForbidden, "forbidden", "需要管理员权限")
			return
		}
		next(w, r)
	})
}

func (s *Server) adminListAccounts(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	page := parseInt(q.Get("page"), 1)
	pageSize := parseInt(q.Get("pageSize"), 50)
	if pageSize > 200 {
		pageSize = 200
	}

	items, total, err := s.quota.ListAccounts(r.Context(), strings.TrimSpace(q.Get("q")), (page-1)*pageSize, pageSize)
	if err != nil {
		writeServerError(w, err)
		return
	}
	// 没单独配额的账号按默认值显示，前端不用再算一次
	for i := range items {
		if items[i].QuotaBytes <= 0 {
			items[i].QuotaBytes = s.defaultQuota
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"items":          items,
		"total":          total,
		"page":           page,
		"pageSize":       pageSize,
		"defaultQuotaMB": s.defaultQuota >> 20,
	})
}

func (s *Server) adminPatchAccount(w http.ResponseWriter, r *http.Request) {
	uid := strings.TrimSpace(r.PathValue("uid"))
	if uid == "" || len(uid) > 64 {
		writeError(w, http.StatusBadRequest, "invalid_argument", "账号 UID 不合法")
		return
	}

	var body struct {
		QuotaMB *int    `json:"quotaMB"`
		Role    *string `json:"role"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 8<<10)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_argument", `请求体需为 {"quotaMB": 200}`)
		return
	}
	if body.QuotaMB == nil && body.Role == nil {
		writeError(w, http.StatusBadRequest, "invalid_argument", "没有需要修改的字段")
		return
	}

	if body.QuotaMB != nil {
		if *body.QuotaMB < minQuotaMB || *body.QuotaMB > maxQuotaMB {
			writeError(w, http.StatusBadRequest, "invalid_argument", "配额需在 1 ~ 10240 MB 之间")
			return
		}
		if err := s.quota.SetQuota(r.Context(), uid, int64(*body.QuotaMB)<<20); err != nil {
			writeServerError(w, err)
			return
		}
	}

	if body.Role != nil {
		role := strings.TrimSpace(*body.Role)
		if role != "admin" && role != "member" {
			writeError(w, http.StatusBadRequest, "invalid_argument", "角色只能是 admin 或 member")
			return
		}
		// 不允许管理员把自己降级，避免把后台锁死
		if ownerOf(r) == uid && role != "admin" {
			writeError(w, http.StatusBadRequest, "invalid_argument", "不能撤销自己的管理员身份")
			return
		}
		if err := s.quota.SetRole(r.Context(), uid, role); err != nil {
			writeServerError(w, err)
			return
		}
	}

	usage, err := s.quota.UsageOf(r.Context(), uid, s.defaultQuota)
	if errors.Is(err, store.ErrNotFound) {
		usage = store.Usage{QuotaBytes: s.defaultQuota}
	} else if err != nil {
		writeServerError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, usage)
}

// ---- 登录白名单 ----

var (
	allowEmailPattern  = regexp.MustCompile(`^[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}$`)
	allowDomainPattern = regexp.MustCompile(`^[a-z0-9]([a-z0-9\-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9\-]*[a-z0-9])?)+$`)
)

func (s *Server) adminListAllowlist(w http.ResponseWriter, r *http.Request) {
	items, err := s.allowlist.ListAllowlist(r.Context())
	if err != nil {
		writeServerError(w, err)
		return
	}
	envItems := []string{}
	if s.auth != nil {
		envItems = s.auth.AllowedEmails()
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"items":    items,
		"envItems": envItems,
		"enforced": len(items) > 0 || len(envItems) > 0,
	})
}

func (s *Server) adminAddAllowlist(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Value string `json:"value"`
		Note  string `json:"note"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4<<10)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_argument", `请求体需为 {"value": "name@example.com"}`)
		return
	}

	value := strings.ToLower(strings.TrimSpace(body.Value))
	value = strings.TrimPrefix(value, "@")
	note := strings.TrimSpace(body.Note)
	if len(note) > 180 {
		note = note[:180]
	}

	kind := "email"
	switch {
	case value == "":
		writeError(w, http.StatusBadRequest, "invalid_argument", "请填写邮箱或域名")
		return
	case strings.Contains(value, "@"):
		if !allowEmailPattern.MatchString(value) || len(value) > 180 {
			writeError(w, http.StatusBadRequest, "invalid_argument", "邮箱格式不正确")
			return
		}
	default:
		kind = "domain"
		if !allowDomainPattern.MatchString(value) || len(value) > 180 {
			writeError(w, http.StatusBadRequest, "invalid_argument", "域名格式不正确，例如 example.com")
			return
		}
	}

	item, err := s.allowlist.AddAllowlist(r.Context(), value, kind, note)
	if errors.Is(err, store.ErrDuplicate) {
		writeError(w, http.StatusConflict, "already_exists", "这个条目已经在白名单里了")
		return
	}
	if err != nil {
		writeServerError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) adminDeleteAllowlist(w http.ResponseWriter, r *http.Request) {
	id := parseInt(r.PathValue("id"), 0)
	if id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid_argument", "条目 ID 不合法")
		return
	}
	if err := s.allowlist.DeleteAllowlist(r.Context(), int64(id)); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "not_found", "条目不存在")
			return
		}
		writeServerError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

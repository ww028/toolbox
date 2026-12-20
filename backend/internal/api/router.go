// Package api 定义对外 HTTP 契约：参数解析、错误映射、响应编码。
package api

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"mime/multipart"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/ww028/toolbox/backend/internal/auth"
	"github.com/ww028/toolbox/backend/internal/service"
	"github.com/ww028/toolbox/backend/internal/store"
	"github.com/ww028/toolbox/backend/internal/telemetry"
)

const (
	defaultPageSize        = 20
	defaultMaxUploadBytes  = 10 << 20
	defaultMaxEbookBytes   = 200 << 20
	defaultMaxRequestBytes = 20 << 20
)

type Server struct {
	images       store.ImageStore
	ebooks       store.EbookStore
	svc          *service.Service
	auth         *auth.Service
	ai           *AIConfig
	transfers    store.TransferStore
	quota        store.QuotaStore
	allowlist    store.AllowlistStore
	checklists   store.ChecklistStore
	aiKeys       store.UserAIKeyStore
	transferDir  string
	transferMax  int64
	maxUpload    int64
	maxEbook     int64
	maxBody      int64
	defaultQuota int64
	// 低于这个剩余空间就拒绝写入，保护同分区的其他站点
	minFreeDisk int64

	// 统一登录（auth.allenwei.top）；任一为空则 SSO 关闭，保留本站验证码登录。
	ssoBaseURL   string
	ssoPublicURL string
	spSecret     string
	spHost       string
	appBaseURL   string

	// telemetry 上报访问事件到 allenwei-admin；未配置密钥时为 nil（禁用）。
	telemetry *telemetry.Client
}

func NewRouter(svc *service.Service, maxUploadBytes, maxEbookBytes int64, authSvc *auth.Service, images store.ImageStore, ebooks store.EbookStore, aiCfg *AIConfig, transfers store.TransferStore, transferDir string, transferMax int64, quota store.QuotaStore, defaultQuota int64, allowlist store.AllowlistStore, checklists store.ChecklistStore, aiKeys store.UserAIKeyStore) http.Handler {
	if maxUploadBytes <= 0 {
		maxUploadBytes = defaultMaxUploadBytes
	}
	if maxEbookBytes <= 0 {
		maxEbookBytes = defaultMaxEbookBytes
	}
	if transferMax <= 0 {
		transferMax = defaultTransferMaxBytes
	}
	if defaultQuota <= 0 {
		defaultQuota = store.DefaultQuotaBytes
	}
	s := &Server{
		images:       images,
		ebooks:       ebooks,
		svc:          svc,
		auth:         authSvc,
		ai:           aiCfg,
		transfers:    transfers,
		quota:        quota,
		allowlist:    allowlist,
		checklists:   checklists,
		aiKeys:       aiKeys,
		transferDir:  transferDir,
		transferMax:  transferMax,
		maxUpload:    maxUploadBytes,
		maxEbook:     maxEbookBytes,
		maxBody:      defaultMaxRequestBytes,
		defaultQuota: defaultQuota,
		minFreeDisk:  envMiB("MIN_FREE_DISK_MB", 2048),
		ssoBaseURL:   strings.TrimSpace(os.Getenv("AUTH_SSO_BASE_URL")),
		ssoPublicURL: strings.TrimSpace(os.Getenv("AUTH_SSO_PUBLIC_URL")),
		spSecret:     strings.TrimSpace(os.Getenv("AUTH_SP_SECRET")),
		spHost:       strings.TrimSpace(os.Getenv("AUTH_SP_HOST")),
		appBaseURL:   strings.TrimRight(strings.TrimSpace(os.Getenv("APP_BASE_URL")), "/"),
		telemetry:    telemetry.FromEnv("tool", "ADMIN_PROJECT_KEY"),
	}
	// 白名单表接进登录校验：env 与库取并集，改完立即生效
	if authSvc != nil && allowlist != nil {
		authSvc.SetAllowlist(allowlist)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/images", s.requireAuth(s.listImages))
	mux.HandleFunc("POST /api/v1/images", s.requireAuth(s.addImage))
	mux.HandleFunc("GET /api/v1/images/{id}", s.requireAuth(s.imageBytes))
	mux.HandleFunc("GET /api/v1/images/{id}/thumb", s.requireAuth(s.imageThumb))
	mux.HandleFunc("DELETE /api/v1/images/{id}", s.requireAuth(s.deleteImage))
	mux.HandleFunc("PUT /api/v1/images/{id}/settings", s.requireAuth(s.saveImageSettings))
	mux.HandleFunc("GET /api/v1/images/{id}/versions", s.requireAuth(s.listImageVersions))
	mux.HandleFunc("POST /api/v1/images/{id}/versions", s.requireAuth(s.addImageVersion))
	mux.HandleFunc("GET /api/v1/images/{id}/versions/{version}/raw", s.requireAuth(s.imageVersionContent))
	mux.HandleFunc("DELETE /api/v1/images/{id}/versions/{version}", s.requireAuth(s.deleteImageVersion))
	// 电子书书架：EPUB、封面与阅读状态都按 owner 存服务端
	mux.HandleFunc("GET /api/v1/ebooks", s.requireAuth(s.listEbooks))
	mux.HandleFunc("POST /api/v1/ebooks", s.requireAuth(s.addEbook))
	mux.HandleFunc("GET /api/v1/ebooks/{id}/raw", s.requireAuth(s.ebookRaw))
	mux.HandleFunc("GET /api/v1/ebooks/{id}/cover", s.requireAuth(s.ebookCover))
	mux.HandleFunc("PATCH /api/v1/ebooks/{id}", s.requireAuth(s.updateEbook))
	mux.HandleFunc("DELETE /api/v1/ebooks/{id}", s.requireAuth(s.deleteEbook))
	mux.HandleFunc("GET /healthz", s.health)
	mux.HandleFunc("GET /api/v1/image-tools/face-preview", s.requireAuth(s.facePreview))
	mux.HandleFunc("POST /api/v1/image-tools/face-preview", s.requireAuth(s.facePreview))

	// AI 阅读：requestId 在鉴权前生成，401/503 也能按同一 ID 排查
	mux.HandleFunc("GET /api/v1/ai/config", withRequestID(s.aiAuth(s.aiConfig)))
	mux.HandleFunc("POST /api/v1/ai/reading", withRequestID(s.aiAuth(s.aiReading)))
	mux.HandleFunc("POST /api/v1/ai/checklist", withRequestID(s.aiAuth(s.aiChecklist)))
	mux.HandleFunc("PUT /api/v1/ai/key", withRequestID(s.aiAuth(s.putAIKey)))
	mux.HandleFunc("DELETE /api/v1/ai/key", withRequestID(s.aiAuth(s.deleteAIKey)))

	// 认证：均为同源 JSON 接口，未登录返回 401
	mux.HandleFunc("POST /api/v1/auth/request", s.authRequest)
	mux.HandleFunc("POST /api/v1/auth/verify", s.authVerify)
	mux.HandleFunc("POST /api/v1/auth/dev-login", s.authDevLogin)
	mux.HandleFunc("GET /api/v1/auth/me", s.authMe)
	mux.HandleFunc("POST /api/v1/auth/logout", s.authLogout)
	mux.HandleFunc("GET /api/v1/auth/sso", s.authSSOStart)
	mux.HandleFunc("GET /api/v1/auth/callback", s.authSSOCallback)

	// 存储配额：前端侧栏进度条与超额提示共用
	mux.HandleFunc("GET /api/v1/quota", s.requireAuth(s.quotaInfo))

	// 出行清单：全部按 owner 隔离；勾选状态与历史记录分开保存
	mux.HandleFunc("GET /api/v1/checklists", s.requireAuth(s.listChecklists))
	mux.HandleFunc("POST /api/v1/checklists", s.requireAuth(s.createChecklist))
	mux.HandleFunc("GET /api/v1/checklists/{id}", s.requireAuth(s.getChecklist))
	mux.HandleFunc("PUT /api/v1/checklists/{id}", s.requireAuth(s.updateChecklist))
	mux.HandleFunc("DELETE /api/v1/checklists/{id}", s.requireAuth(s.deleteChecklist))
	mux.HandleFunc("PUT /api/v1/checklists/{id}/state", s.requireAuth(s.saveChecklistState))
	mux.HandleFunc("DELETE /api/v1/checklists/{id}/state", s.requireAuth(s.resetChecklistState))
	mux.HandleFunc("POST /api/v1/checklists/{id}/complete", s.requireAuth(s.completeChecklist))
	mux.HandleFunc("GET /api/v1/checklists/{id}/runs", s.requireAuth(s.listChecklistRuns))
	mux.HandleFunc("DELETE /api/v1/checklists/{id}/runs/{runId}", s.requireAuth(s.deleteChecklistRun))
	mux.HandleFunc("POST /api/v1/checklists/{id}/share", s.requireAuth(s.createChecklistShare))
	mux.HandleFunc("DELETE /api/v1/checklists/{id}/share", s.requireAuth(s.revokeChecklistShare))

	// 管理后台：账号列表与配额调整，仅 role=admin 可用
	mux.HandleFunc("GET /api/v1/admin/accounts", s.requireAdmin(s.adminListAccounts))
	mux.HandleFunc("PATCH /api/v1/admin/accounts/{uid}", s.requireAdmin(s.adminPatchAccount))
	mux.HandleFunc("GET /api/v1/admin/allowlist", s.requireAdmin(s.adminListAllowlist))
	mux.HandleFunc("POST /api/v1/admin/allowlist", s.requireAdmin(s.adminAddAllowlist))
	mux.HandleFunc("DELETE /api/v1/admin/allowlist/{id}", s.requireAdmin(s.adminDeleteAllowlist))

	// 文件接口全部要求登录，owner 由 Cookie 派生，库里不存明文邮箱
	mux.HandleFunc("GET /api/v1/files", s.requireAuth(s.listFiles))
	mux.HandleFunc("POST /api/v1/files", s.requireAuth(s.uploadFiles))
	mux.HandleFunc("GET /api/v1/files/{id}", s.requireAuth(s.getFile))
	mux.HandleFunc("GET /api/v1/files/{id}/raw", s.requireAuth(s.rawFile))
	mux.HandleFunc("PATCH /api/v1/files/{id}", s.requireAuth(s.renameFile))
	mux.HandleFunc("PUT /api/v1/files/{id}/content", s.requireAuth(s.updateContent))
	mux.HandleFunc("DELETE /api/v1/files/{id}", s.requireAuth(s.deleteFile))
	mux.HandleFunc("POST /api/v1/files/{id}/share", s.requireAuth(s.createShare))
	mux.HandleFunc("DELETE /api/v1/files/{id}/share", s.requireAuth(s.revokeShare))
	// 公开只读：链接本身是凭证，不走登录校验
	mux.HandleFunc("GET /api/v1/share/{token}", s.getShared)
	mux.HandleFunc("GET /api/v1/share/checklist/{token}", s.getSharedChecklist)

	// Office 转换：登录后把文件交给本机 Worker，结果直接回传
	mux.HandleFunc("POST /api/v1/convert", s.requireAuth(s.convertOffice))

	// 文件中转站：登录后管理自己的上传；公开下载只凭链接 token
	mux.HandleFunc("POST /api/v1/transfers", s.requireAuth(s.createTransfer))
	mux.HandleFunc("GET /api/v1/transfers", s.requireAuth(s.listTransfers))
	mux.HandleFunc("DELETE /api/v1/transfers/{id}", s.requireAuth(s.deleteTransfer))
	mux.HandleFunc("GET /api/v1/public/transfers/{token}", s.getTransferMeta)
	mux.HandleFunc("GET /api/v1/public/transfers/{token}/raw", s.downloadTransfer)
	if transfers != nil {
		go s.cleanupTransfersLoop()
	}
	return mux
}

type summary struct {
	ID        int64     `json:"id"`
	Title     string    `json:"title"`
	Filename  string    `json:"filename"`
	Size      int       `json:"size"`
	Revision  int       `json:"revision"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type detail struct {
	summary
	Content string `json:"content"`
}

func toSummary(d store.Document) summary {
	return summary{
		ID: d.ID, Title: d.Title, Filename: d.Filename, Size: d.Size, Revision: d.Revision,
		CreatedAt: d.CreatedAt, UpdatedAt: d.UpdatedAt,
	}
}

func (s *Server) health(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) listFiles(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	page := parseInt(q.Get("page"), 1)
	pageSize := parseInt(q.Get("pageSize"), defaultPageSize)

	result, err := s.svc.List(r.Context(), ownerOf(r), q.Get("q"), page, pageSize)
	if err != nil {
		writeServerError(w, err)
		return
	}

	items := make([]summary, 0, len(result.Items))
	for _, d := range result.Items {
		items = append(items, toSummary(d))
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"items":    items,
		"total":    result.Total,
		"page":     result.Page,
		"pageSize": result.PageSize,
	})
}

func (s *Server) uploadFiles(w http.ResponseWriter, r *http.Request) {
	if !s.diskGuard(w) {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, s.maxBody)
	if err := r.ParseMultipartForm(8 << 20); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			writeError(w, http.StatusRequestEntityTooLarge, "file_too_large", "上传内容超过限制")
			return
		}
		writeError(w, http.StatusBadRequest, "invalid_argument", "请使用 multipart/form-data 并携带 files 字段")
		return
	}
	defer func() { _ = r.MultipartForm.RemoveAll() }()

	headers := r.MultipartForm.File["files"]
	if len(headers) == 0 {
		headers = r.MultipartForm.File["file"]
	}
	if len(headers) == 0 {
		writeError(w, http.StatusBadRequest, "invalid_argument", "没有收到文件")
		return
	}

	items := make([]summary, 0, len(headers))
	duplicated := make([]summary, 0)
	failures := make([]map[string]string, 0)

	base, err := s.baseUsage(r.Context(), ownerOf(r))
	if err != nil {
		writeServerError(w, err)
		return
	}
	// pending 累计本次请求已写入的字节：库里的用量还没包含它们
	var pending int64

	for _, header := range headers {
		data, err := s.readFilePart(header)
		if err != nil {
			failures = append(failures, map[string]string{
				"filename": header.Filename, "code": "invalid_argument", "message": err.Error(),
			})
			continue
		}

		if base.UsedBytes+pending+int64(len(data)) > base.QuotaBytes {
			failures = append(failures, map[string]string{
				"filename": header.Filename,
				"code":     "quota_exceeded",
				"message":  (&quotaError{Used: base.UsedBytes + pending, Quota: base.QuotaBytes, Need: int64(len(data))}).Error(),
			})
			continue
		}

		doc, created, err := s.svc.Upload(r.Context(), ownerOf(r), header.Filename, data)
		if err != nil {
			var bizErr *service.Error
			if errors.As(err, &bizErr) {
				failures = append(failures, map[string]string{
					"filename": header.Filename, "code": bizErr.Code, "message": bizErr.Message,
				})
			} else {
				log.Printf("upload %s: %v", header.Filename, err)
				failures = append(failures, map[string]string{
					"filename": header.Filename, "code": "internal", "message": "服务端处理失败",
				})
			}
			continue
		}

		if created {
			pending += int64(doc.Size)
			items = append(items, toSummary(*doc))
		} else {
			duplicated = append(duplicated, toSummary(*doc))
		}
	}

	status := http.StatusCreated
	if len(items) == 0 {
		status = http.StatusOK
	}
	writeJSON(w, status, map[string]any{
		"items":      items,
		"duplicated": duplicated,
		"failures":   failures,
	})
}

func (s *Server) readFilePart(fh *multipart.FileHeader) ([]byte, error) {
	f, err := fh.Open()
	if err != nil {
		return nil, errors.New("无法读取上传文件")
	}
	defer func() { _ = f.Close() }()

	data, err := io.ReadAll(io.LimitReader(f, s.maxUpload+1))
	if err != nil {
		return nil, errors.New("读取上传文件失败")
	}
	if int64(len(data)) > s.maxUpload {
		return nil, errors.New("单个文件不能超过 " + strconv.FormatInt(s.maxUpload/(1<<20), 10) + "MB")
	}
	return data, nil
}

func (s *Server) getFile(w http.ResponseWriter, r *http.Request) {
	id, ok := parseID(w, r)
	if !ok {
		return
	}
	doc, err := s.svc.Get(r.Context(), ownerOf(r), id)
	if err != nil {
		writeServerError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, detail{summary: toSummary(*doc), Content: doc.Content})
}

func (s *Server) rawFile(w http.ResponseWriter, r *http.Request) {
	id, ok := parseID(w, r)
	if !ok {
		return
	}
	doc, err := s.svc.Get(r.Context(), ownerOf(r), id)
	if err != nil {
		writeServerError(w, err)
		return
	}

	w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
	w.Header().Set("Content-Disposition", contentDisposition(doc.Filename))
	w.Header().Set("Content-Length", strconv.Itoa(len(doc.Content)))
	_, _ = io.WriteString(w, doc.Content)
}

func (s *Server) renameFile(w http.ResponseWriter, r *http.Request) {
	id, ok := parseID(w, r)
	if !ok {
		return
	}

	var body struct {
		Title string `json:"title"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_argument", "请求体需为 {\"title\": \"...\"}")
		return
	}

	doc, err := s.svc.UpdateTitle(r.Context(), ownerOf(r), id, body.Title)
	if err != nil {
		writeServerError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, toSummary(*doc))
}

func (s *Server) updateContent(w http.ResponseWriter, r *http.Request) {
	if !s.diskGuard(w) {
		return
	}
	id, ok := parseID(w, r)
	if !ok {
		return
	}

	var body struct {
		Content      string `json:"content"`
		BaseRevision int    `json:"baseRevision"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, s.maxUpload+(2<<20))).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_argument", "请求体需为 {\"content\": \"...\", \"baseRevision\": 0}")
		return
	}

	if body.BaseRevision < 0 {
		writeError(w, http.StatusBadRequest, "invalid_argument", "baseRevision 不合法")
		return
	}

	// 正文变大才需要预检差额；变小或持平不占额外空间
	old, err := s.svc.Get(r.Context(), ownerOf(r), id)
	if err != nil {
		writeServerError(w, err)
		return
	}
	if delta := int64(len(body.Content)) - int64(old.Size); delta > 0 {
		if err := s.checkQuota(r.Context(), ownerOf(r), delta); err != nil {
			if !writeQuotaError(w, err) {
				writeServerError(w, err)
			}
			return
		}
	}

	doc, err := s.svc.UpdateContent(r.Context(), ownerOf(r), id, body.Content, body.BaseRevision)
	if err != nil {
		writeServerError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, detail{summary: toSummary(*doc), Content: doc.Content})
}

func (s *Server) deleteFile(w http.ResponseWriter, r *http.Request) {
	id, ok := parseID(w, r)
	if !ok {
		return
	}
	if err := s.svc.Delete(r.Context(), ownerOf(r), id); err != nil {
		writeServerError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---- helpers ----

func parseID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(strings.TrimSpace(r.PathValue("id")), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid_argument", "文件 ID 不合法")
		return 0, false
	}
	return id, true
}

func parseInt(raw string, fallback int) int {
	if raw == "" {
		return fallback
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v <= 0 {
		return fallback
	}
	return v
}

// contentDisposition 用 ASCII 兜底名 + RFC5987 UTF-8 真名，中文文件名也能正确下载。
func contentDisposition(filename string) string {
	ext := filepath.Ext(filename)
	if ext == "" {
		ext = ".md"
	}
	return "attachment; filename=\"download" + ext + "\"; filename*=UTF-8''" + url.PathEscape(filename)
}

func writeServerError(w http.ResponseWriter, err error) {
	var bizErr *service.Error
	if errors.As(err, &bizErr) {
		writeError(w, statusForCode(bizErr.Code), bizErr.Code, bizErr.Message)
		return
	}
	log.Printf("internal error: %v", err)
	writeError(w, http.StatusInternalServerError, "internal", "服务端内部错误")
}

func statusForCode(code string) int {
	switch code {
	case "not_found":
		return http.StatusNotFound
	case "file_too_large":
		return http.StatusRequestEntityTooLarge
	case "unsupported_type":
		return http.StatusUnsupportedMediaType
	case "invalid_encoding":
		return http.StatusBadRequest
	case "conflict", "checksum_conflict":
		return http.StatusConflict
	default:
		return http.StatusBadRequest
	}
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]any{
		"error": map[string]string{"code": code, "message": message},
	})
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

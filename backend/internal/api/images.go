package api

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/ww028/toolbox/backend/internal/store"
)

func (s *Server) listImages(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	q := r.URL.Query()
	page := parseInt(q.Get("page"), 1)
	pageSize := parseInt(q.Get("pageSize"), 24)
	if pageSize > 100 {
		pageSize = 100
	}
	items, total, err := s.images.ListImages(r.Context(), ownerOf(r), (page-1)*pageSize, pageSize)
	if err != nil {
		writeServerError(w, err)
		return
	}
	if items == nil {
		items = []store.Image{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items, "total": total, "page": page, "pageSize": pageSize})
}
func (s *Server) addImage(w http.ResponseWriter, r *http.Request) {
	if !s.diskGuard(w) {
		return
	}
	name := strings.TrimSpace(r.URL.Query().Get("filename"))
	if name == "" || utf8.RuneCountInString(name) > 255 {
		writeError(w, 400, "invalid_argument", "文件名无效")
		return
	}
	b, err := io.ReadAll(http.MaxBytesReader(w, r.Body, s.maxUpload))
	if err != nil {
		var limit *http.MaxBytesError
		if errors.As(err, &limit) {
			writeError(w, 413, "file_too_large", "原图超过服务器上传大小限制")
			return
		}
		writeError(w, 400, "invalid_argument", "读取原图失败")
		return
	}
	mime := http.DetectContentType(b)
	switch mime {
	case "image/jpeg", "image/png", "image/webp":
	default:
		writeError(w, 415, "unsupported_type", "仅支持 JPEG、PNG、WebP")
		return
	}
	// 原图与缩略图都存进 image_library，配额按两者之和计
	thumb := makeThumb(b, mime)
	if err := s.checkQuota(r.Context(), ownerOf(r), int64(len(b)+len(thumb))); err != nil {
		if !writeQuotaError(w, err) {
			writeServerError(w, err)
		}
		return
	}
	item, err := s.images.AddImage(r.Context(), ownerOf(r), name, mime, b, thumb)
	if err != nil {
		writeServerError(w, err)
		return
	}
	writeJSON(w, 201, item)
}

func (s *Server) imageThumb(w http.ResponseWriter, r *http.Request) {
	id, ok := parseID(w, r)
	if !ok {
		return
	}
	b, mime, err := s.images.ImageThumb(r.Context(), ownerOf(r), id)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "not_found", "图片不存在")
		return
	}
	if err != nil {
		writeServerError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "private, max-age=3600")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Type", mime)
	_, _ = w.Write(b)
}

func (s *Server) deleteImage(w http.ResponseWriter, r *http.Request) {
	id, ok := parseID(w, r)
	if !ok {
		return
	}
	if err := s.images.DeleteImage(r.Context(), ownerOf(r), id); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "not_found", "图片不存在")
			return
		}
		writeServerError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
func (s *Server) imageBytes(w http.ResponseWriter, r *http.Request) {
	id, ok := parseID(w, r)
	if !ok {
		return
	}
	b, mime, err := s.images.ImageBytes(r.Context(), ownerOf(r), id)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, 404, "not_found", "图片不存在")
		return
	}
	if err != nil {
		writeServerError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Disposition", "attachment")
	w.Header().Set("Content-Type", mime)
	_, _ = w.Write(b)
}
func (s *Server) saveImageSettings(w http.ResponseWriter, r *http.Request) {
	id, ok := parseID(w, r)
	if !ok {
		return
	}
	var body struct {
		Revision int             `json:"revision"`
		Settings json.RawMessage `json:"settings"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&body); err != nil || body.Revision < 1 || len(body.Settings) == 0 || body.Settings[0] != '{' {
		writeError(w, 400, "invalid_argument", "编辑设置无效")
		return
	}
	err := s.images.SaveImageSettings(r.Context(), ownerOf(r), id, body.Revision, body.Settings)
	if errors.Is(err, store.ErrConflict) {
		writeError(w, 409, "conflict", "图片已变更，请重新打开后编辑")
		return
	}
	if err != nil {
		writeServerError(w, err)
		return
	}
	w.WriteHeader(204)
}

func (s *Server) listImageVersions(w http.ResponseWriter, r *http.Request) {
	id, ok := parseID(w, r)
	if !ok {
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	items, err := s.images.ListImageVersions(r.Context(), ownerOf(r), id)
	if err != nil {
		writeServerError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) addImageVersion(w http.ResponseWriter, r *http.Request) {
	if !s.diskGuard(w) {
		return
	}
	id, ok := parseID(w, r)
	if !ok {
		return
	}
	q := r.URL.Query()
	name := strings.TrimSpace(q.Get("filename"))
	if name == "" || utf8.RuneCountInString(name) > 255 {
		writeError(w, http.StatusBadRequest, "invalid_argument", "成品文件名无效")
		return
	}
	width := parseInt(q.Get("width"), 0)
	height := parseInt(q.Get("height"), 0)
	if width < 1 || height < 1 {
		writeError(w, http.StatusBadRequest, "invalid_argument", "成品尺寸无效")
		return
	}

	b, err := io.ReadAll(http.MaxBytesReader(w, r.Body, s.maxUpload))
	if err != nil {
		var limit *http.MaxBytesError
		if errors.As(err, &limit) {
			writeError(w, http.StatusRequestEntityTooLarge, "file_too_large", "成品超过服务器上传大小限制")
			return
		}
		writeError(w, http.StatusBadRequest, "invalid_argument", "读取成品失败")
		return
	}
	if len(b) == 0 {
		writeError(w, http.StatusBadRequest, "invalid_argument", "成品内容为空")
		return
	}

	mime := http.DetectContentType(b)
	var format string
	switch mime {
	case "image/jpeg":
		format = "jpeg"
	case "image/png":
		format = "png"
	case "image/webp":
		format = "webp"
	default:
		writeError(w, http.StatusUnsupportedMediaType, "unsupported_type", "成品只能是 JPEG、PNG 或 WebP")
		return
	}

	if err := s.checkQuota(r.Context(), ownerOf(r), int64(len(b))); err != nil {
		if !writeQuotaError(w, err) {
			writeServerError(w, err)
		}
		return
	}

	item, err := s.images.AddImageVersion(r.Context(), ownerOf(r), id, name, mime, format, width, height, b)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "not_found", "图片不存在")
		return
	}
	if err != nil {
		writeServerError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, item)
}

func (s *Server) imageVersionContent(w http.ResponseWriter, r *http.Request) {
	id, ok := parseID(w, r)
	if !ok {
		return
	}
	versionID, err := strconv.ParseInt(strings.TrimSpace(r.PathValue("version")), 10, 64)
	if err != nil || versionID <= 0 {
		writeError(w, http.StatusBadRequest, "invalid_argument", "版本 ID 不合法")
		return
	}
	b, mime, name, err := s.images.ImageVersionContent(r.Context(), ownerOf(r), id, versionID)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "not_found", "历史版本不存在")
		return
	}
	if err != nil {
		writeServerError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Disposition", contentDisposition(name))
	w.Header().Set("Content-Type", mime)
	_, _ = w.Write(b)
}

func (s *Server) deleteImageVersion(w http.ResponseWriter, r *http.Request) {
	id, ok := parseID(w, r)
	if !ok {
		return
	}
	versionID, err := strconv.ParseInt(strings.TrimSpace(r.PathValue("version")), 10, 64)
	if err != nil || versionID <= 0 {
		writeError(w, http.StatusBadRequest, "invalid_argument", "版本 ID 不合法")
		return
	}
	if err := s.images.DeleteImageVersion(r.Context(), ownerOf(r), id, versionID); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "not_found", "历史版本不存在")
			return
		}
		writeServerError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

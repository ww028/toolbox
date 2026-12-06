package api

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/ww028/toolbox/backend/internal/store"
)

const defaultTransferMaxBytes int64 = 200 << 20

type transferResponse struct {
	ID           int64     `json:"id"`
	Token        string    `json:"token"`
	Filename     string    `json:"filename"`
	Mime         string    `json:"mime"`
	Size         int64     `json:"size"`
	CreatedAt    time.Time `json:"createdAt"`
	ExpiresAt    time.Time `json:"expiresAt"`
	Path         string    `json:"path"`
	DownloadPath string    `json:"downloadPath"`
}

func toTransferResponse(item store.Transfer) transferResponse {
	return transferResponse{
		ID:           item.ID,
		Token:        item.Token,
		Filename:     item.Filename,
		Mime:         item.Mime,
		Size:         item.Size,
		CreatedAt:    item.CreatedAt,
		ExpiresAt:    item.ExpiresAt,
		Path:         "/t/" + item.Token,
		DownloadPath: "/api/v1/public/transfers/" + item.Token + "/raw",
	}
}

func (s *Server) transferEnabled(w http.ResponseWriter) bool {
	if s.transfers == nil || s.transferDir == "" {
		writeError(w, http.StatusServiceUnavailable, "transfer_disabled", "文件中转站未启用")
		return false
	}
	return true
}

func (s *Server) createTransfer(w http.ResponseWriter, r *http.Request) {
	if !s.diskGuard(w) {
		return
	}
	if !s.transferEnabled(w) {
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, s.transferMax+(16<<20))
	if err := r.ParseMultipartForm(8 << 20); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			writeError(w, http.StatusRequestEntityTooLarge, "file_too_large", "上传内容超过限制")
			return
		}
		writeError(w, http.StatusBadRequest, "invalid_argument", "请使用 multipart/form-data 并携带 file 字段")
		return
	}
	defer func() { _ = r.MultipartForm.RemoveAll() }()

	headers := r.MultipartForm.File["file"]
	if len(headers) == 0 {
		headers = r.MultipartForm.File["files"]
	}
	if len(headers) == 0 {
		writeError(w, http.StatusBadRequest, "invalid_argument", "没有收到文件")
		return
	}

	header := headers[0]
	if header.Size > s.transferMax {
		writeError(w, http.StatusRequestEntityTooLarge, "file_too_large",
			fmt.Sprintf("文件不能超过 %d MB", s.transferMax/(1<<20)))
		return
	}

	token, err := newTransferToken()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal", "生成链接失败")
		return
	}
	if err := os.MkdirAll(s.transferDir, 0o755); err != nil {
		log.Printf("transfer mkdir: %v", err)
		writeError(w, http.StatusInternalServerError, "internal", "存储目录不可用")
		return
	}

	source, err := header.Open()
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_argument", "无法读取上传文件")
		return
	}
	defer func() { _ = source.Close() }()

	finalPath := filepath.Join(s.transferDir, token)
	tempPath := finalPath + ".tmp"
	target, err := os.OpenFile(tempPath, os.O_WRONLY|os.O_CREATE|os.O_TRUNC, 0o600)
	if err != nil {
		log.Printf("transfer temp file: %v", err)
		writeError(w, http.StatusInternalServerError, "internal", "无法写入文件")
		return
	}

	written, copyErr := io.Copy(target, io.LimitReader(source, s.transferMax+1))
	closeErr := target.Close()
	if copyErr != nil || closeErr != nil {
		_ = os.Remove(tempPath)
		log.Printf("transfer copy: %v / close: %v", copyErr, closeErr)
		writeError(w, http.StatusInternalServerError, "internal", "写入文件失败")
		return
	}
	if written > s.transferMax {
		_ = os.Remove(tempPath)
		writeError(w, http.StatusRequestEntityTooLarge, "file_too_large",
			fmt.Sprintf("文件不能超过 %d MB", s.transferMax/(1<<20)))
		return
	}
	if err := os.Rename(tempPath, finalPath); err != nil {
		_ = os.Remove(tempPath)
		log.Printf("transfer rename: %v", err)
		writeError(w, http.StatusInternalServerError, "internal", "保存文件失败")
		return
	}

	mimeType := header.Header.Get("Content-Type")
	if mimeType == "" {
		if ext := filepath.Ext(header.Filename); ext != "" {
			mimeType = mime.TypeByExtension(ext)
		}
	}
	if mimeType == "" {
		mimeType = "application/octet-stream"
	}
	if len(mimeType) > 128 {
		mimeType = mimeType[:128]
	}

	item, err := s.transfers.CreateTransfer(r.Context(), store.Transfer{
		Owner:     ownerOf(r),
		Token:     token,
		Filename:  transferFilename(header.Filename),
		Mime:      mimeType,
		Size:      written,
		ExpiresAt: time.Now().Add(transferExpiry(r.FormValue("expiresIn"))),
	})
	if err != nil {
		_ = os.Remove(finalPath)
		log.Printf("transfer insert: %v", err)
		writeError(w, http.StatusInternalServerError, "internal", "保存记录失败")
		return
	}

	writeJSON(w, http.StatusCreated, toTransferResponse(item))
}

func (s *Server) listTransfers(w http.ResponseWriter, r *http.Request) {
	if !s.transferEnabled(w) {
		return
	}
	s.cleanupExpiredTransfers()
	items, err := s.transfers.ListTransfers(r.Context(), ownerOf(r), time.Now())
	if err != nil {
		writeServerError(w, err)
		return
	}
	result := make([]transferResponse, 0, len(items))
	for _, item := range items {
		result = append(result, toTransferResponse(item))
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": result})
}

func (s *Server) deleteTransfer(w http.ResponseWriter, r *http.Request) {
	if !s.transferEnabled(w) {
		return
	}
	id, err := strconv.ParseInt(strings.TrimSpace(r.PathValue("id")), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid_argument", "传输 ID 不合法")
		return
	}
	token, err := s.transfers.DeleteTransfer(r.Context(), ownerOf(r), id)
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "not_found", "记录不存在")
		return
	}
	if err != nil {
		writeServerError(w, err)
		return
	}
	_ = os.Remove(filepath.Join(s.transferDir, token))
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) getTransferMeta(w http.ResponseWriter, r *http.Request) {
	if !s.transferEnabled(w) {
		return
	}
	item, ok := s.lookupTransfer(w, r)
	if !ok {
		return
	}
	w.Header().Set("X-Robots-Tag", "noindex, nofollow")
	writeJSON(w, http.StatusOK, map[string]any{
		"filename":  item.Filename,
		"mime":      item.Mime,
		"size":      item.Size,
		"expiresAt": item.ExpiresAt,
	})
}

func (s *Server) downloadTransfer(w http.ResponseWriter, r *http.Request) {
	if !s.transferEnabled(w) {
		return
	}
	item, ok := s.lookupTransfer(w, r)
	if !ok {
		return
	}
	file, err := os.Open(filepath.Join(s.transferDir, item.Token))
	if err != nil {
		log.Printf("transfer open %d: %v", item.ID, err)
		writeError(w, http.StatusNotFound, "not_found", "文件不存在")
		return
	}
	defer func() { _ = file.Close() }()
	info, err := file.Stat()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "internal", "读取文件失败")
		return
	}

	w.Header().Set("Content-Type", item.Mime)
	w.Header().Set("Content-Disposition", transferDisposition(item.Filename))
	w.Header().Set("X-Robots-Tag", "noindex, nofollow")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.Header().Set("Cache-Control", "private, no-store")
	http.ServeContent(w, r, item.Filename, info.ModTime(), file)
}

func (s *Server) lookupTransfer(w http.ResponseWriter, r *http.Request) (*store.Transfer, bool) {
	token := strings.TrimSpace(r.PathValue("token"))
	if !validTransferToken(token) {
		writeError(w, http.StatusNotFound, "not_found", "链接不存在或已过期")
		return nil, false
	}
	item, err := s.transfers.GetTransfer(r.Context(), token, time.Now())
	if errors.Is(err, store.ErrNotFound) {
		s.cleanupExpiredTransfers()
		writeError(w, http.StatusNotFound, "not_found", "链接不存在或已过期")
		return nil, false
	}
	if err != nil {
		writeServerError(w, err)
		return nil, false
	}
	return item, true
}

func (s *Server) cleanupExpiredTransfers() {
	if s.transfers == nil || s.transferDir == "" {
		return
	}
	tokens, err := s.transfers.DeleteExpiredTransfers(context.Background(), time.Now())
	if err != nil {
		log.Printf("transfer cleanup: %v", err)
		return
	}
	for _, token := range tokens {
		if err := os.Remove(filepath.Join(s.transferDir, token)); err != nil && !errors.Is(err, os.ErrNotExist) {
			log.Printf("transfer cleanup file %s: %v", token, err)
		}
	}
}

func (s *Server) cleanupTransfersLoop() {
	ticker := time.NewTicker(time.Hour)
	defer ticker.Stop()
	for range ticker.C {
		s.cleanupExpiredTransfers()
	}
}

func newTransferToken() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

func validTransferToken(token string) bool {
	if len(token) != 64 {
		return false
	}
	_, err := hex.DecodeString(token)
	return err == nil
}

func transferExpiry(raw string) time.Duration {
	switch strings.TrimSpace(raw) {
	case "1h":
		return time.Hour
	case "7d":
		return 7 * 24 * time.Hour
	default:
		return 24 * time.Hour
	}
}

func transferFilename(raw string) string {
	name := filepath.Base(strings.ReplaceAll(raw, "\\", "/"))
	name = strings.TrimSpace(name)
	if name == "" || name == "." || name == "/" {
		name = "download"
	}
	if utf8.RuneCountInString(name) > 200 {
		name = string([]rune(name)[:200])
	}
	return name
}

func transferDisposition(filename string) string {
	ext := filepath.Ext(filename)
	return "attachment; filename=\"download" + ext + "\"; filename*=UTF-8''" + url.PathEscape(filename)
}

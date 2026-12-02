package api

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"os"
	"strings"
	"time"
)

// The private worker URL comes only from deployment configuration. Never forward
// session cookies or filenames. The worker returns local detail patches, not a replaced face.
func (s *Server) facePreview(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	base := strings.TrimRight(os.Getenv("FACE_AI_URL"), "/")
	if base == "" {
		writeError(w, 503, "ai_unavailable", "此实例尚未启用人脸增强服务")
		return
	}
	path := "/ready"
	var body []byte
	if r.Method == http.MethodPost {
		path = "/preview"
		// Require a same-origin JS request; do not accept cross-site form posts.
		if r.Header.Get("Content-Type") != "application/octet-stream" {
			writeError(w, 415, "invalid_image", "请求类型不正确")
			return
		}
		var err error
		body, err = io.ReadAll(http.MaxBytesReader(w, r.Body, s.maxUpload))
		if err != nil {
			writeError(w, 413, "image_too_large", "图片超过此实例的上传限制")
			return
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 50*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, r.Method, base+path, bytes.NewReader(body))
	if err != nil {
		writeError(w, 503, "ai_unavailable", "人脸增强服务配置错误")
		return
	}
	req.Header.Set("Content-Type", "application/octet-stream")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		writeError(w, 503, "ai_unavailable", "人脸增强服务未就绪或已超时，原图未改动")
		return
	}
	defer res.Body.Close()
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(res.StatusCode)
	_, _ = io.Copy(w, res.Body)
}

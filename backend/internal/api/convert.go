package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	defaultConvertMaxMB   = 50
	defaultConvertTimeout = 180 * time.Second
)

// convertTargetForExt 返回该扩展名唯一允许的目标格式。
func convertTargetForExt(ext string) (string, bool) {
	switch ext {
	case ".doc", ".docx", ".ppt", ".pptx":
		return "pdf", true
	case ".pdf":
		return "docx", true
	default:
		return "", false
	}
}

func convertMaxBytes() int64 {
	if v, err := strconv.Atoi(os.Getenv("CONVERT_MAX_MB")); err == nil && v > 0 {
		return int64(v) << 20
	}
	return defaultConvertMaxMB << 20
}

func convertOutputName(name, target string) string {
	clean := path.Base(strings.ReplaceAll(strings.TrimSpace(name), "\\", "/"))
	base := strings.TrimSuffix(clean, path.Ext(clean))
	base = strings.TrimSpace(base)
	if base == "" || base == "." || base == "/" {
		base = "converted"
	}
	if utf8.RuneCountInString(base) > 180 {
		base = string([]rune(base)[:180])
	}
	return base + "." + target
}

func convertDisposition(filename string) string {
	ext := path.Ext(filename)
	return `attachment; filename="converted` + ext + `"; filename*=UTF-8''` + url.PathEscape(filename)
}

// convertOffice 把浏览器上传的文件转发给本机转换 Worker。
// Worker 只监听 127.0.0.1；Go 负责登录、大小、类型与错误映射。
func (s *Server) convertOffice(w http.ResponseWriter, r *http.Request) {
	base := strings.TrimRight(os.Getenv("OFFICE_WORKER_URL"), "/")
	if base == "" {
		writeError(w, http.StatusServiceUnavailable, "convert_unavailable", "此实例尚未启用 Office 转换服务")
		return
	}

	maxBytes := convertMaxBytes()
	r.Body = http.MaxBytesReader(w, r.Body, maxBytes+(16<<20))
	if err := r.ParseMultipartForm(8 << 20); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			writeError(w, http.StatusRequestEntityTooLarge, "file_too_large", "文件超过此实例的转换上限")
			return
		}
		writeError(w, http.StatusBadRequest, "invalid_file", "请使用 multipart/form-data 并携带 file 字段")
		return
	}
	defer func() {
		if r.MultipartForm != nil {
			_ = r.MultipartForm.RemoveAll()
		}
	}()

	file, header, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_file", "没有收到文件")
		return
	}
	defer func() { _ = file.Close() }()

	target := strings.ToLower(strings.TrimSpace(r.FormValue("target")))
	ext := strings.ToLower(path.Ext(header.Filename))
	expected, ok := convertTargetForExt(ext)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid_file", "仅支持 Word、PPT 与 PDF 文件")
		return
	}
	if target != expected {
		writeError(w, http.StatusBadRequest, "invalid_target", "该文件只支持转换为 "+strings.ToUpper(expected))
		return
	}
	if header.Size > maxBytes {
		writeError(w, http.StatusRequestEntityTooLarge, "file_too_large", "文件不能超过 "+strconv.FormatInt(maxBytes>>20, 10)+" MB")
		return
	}

	body, err := io.ReadAll(io.LimitReader(file, maxBytes+1))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_file", "读取上传文件失败")
		return
	}
	if len(body) == 0 {
		writeError(w, http.StatusBadRequest, "invalid_file", "文件内容为空")
		return
	}
	if int64(len(body)) > maxBytes {
		writeError(w, http.StatusRequestEntityTooLarge, "file_too_large", "文件不能超过 "+strconv.FormatInt(maxBytes>>20, 10)+" MB")
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), defaultConvertTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/convert", bytes.NewReader(body))
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "convert_unavailable", "转换服务配置错误")
		return
	}
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("X-Target", target)
	req.Header.Set("X-Filename", url.PathEscape(header.Filename))

	res, err := http.DefaultClient.Do(req)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) {
			writeError(w, http.StatusGatewayTimeout, "convert_timeout", "转换超时，请拆分文档后重试")
			return
		}
		writeError(w, http.StatusServiceUnavailable, "convert_unavailable", "转换服务未就绪，请稍后重试")
		return
	}
	defer func() { _ = res.Body.Close() }()

	if res.StatusCode != http.StatusOK {
		var payload struct {
			Error struct {
				Code    string `json:"code"`
				Message string `json:"message"`
			} `json:"error"`
		}
		_ = json.NewDecoder(io.LimitReader(res.Body, 32<<10)).Decode(&payload)
		code := payload.Error.Code
		if code == "" {
			code = "convert_failed"
		}
		message := payload.Error.Message
		if message == "" {
			message = "转换失败，请稍后重试"
		}
		status := res.StatusCode
		if status < 400 || status > 599 {
			status = http.StatusBadGateway
		}
		writeError(w, status, code, message)
		return
	}

	outputName := convertOutputName(header.Filename, target)
	contentType := res.Header.Get("Content-Type")
	if contentType == "" {
		if target == "pdf" {
			contentType = "application/pdf"
		} else {
			contentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
		}
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", convertDisposition(outputName))
	w.Header().Set("Cache-Control", "no-store")
	if res.Header.Get("Content-Length") != "" {
		w.Header().Set("Content-Length", res.Header.Get("Content-Length"))
	}
	if fallback := res.Header.Get("X-Convert-Fallback"); fallback != "" {
		w.Header().Set("X-Convert-Fallback", fallback)
	}
	w.WriteHeader(http.StatusOK)
	if _, err := io.Copy(w, res.Body); err != nil {
		log.Printf("convert stream: %v", err)
	}
}

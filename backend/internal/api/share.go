package api

import (
	"net/http"
)

// createShare 生成只读链接；重复调用即轮换，旧链接立即失效。
func (s *Server) createShare(w http.ResponseWriter, r *http.Request) {
	id, ok := parseID(w, r)
	if !ok {
		return
	}
	token, err := s.svc.CreateShare(r.Context(), ownerOf(r), id)
	if err != nil {
		writeServerError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"token": token,
		"path":  "/s/" + token,
	})
}

// revokeShare 撤销共享链接。
func (s *Server) revokeShare(w http.ResponseWriter, r *http.Request) {
	id, ok := parseID(w, r)
	if !ok {
		return
	}
	if err := s.svc.RevokeShare(r.Context(), ownerOf(r), id); err != nil {
		writeServerError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// getShared 公开只读接口：链接本身是凭证，不校验登录态。
func (s *Server) getShared(w http.ResponseWriter, r *http.Request) {
	token := r.PathValue("token")
	doc, err := s.svc.GetShared(r.Context(), token)
	if err != nil {
		writeServerError(w, err)
		return
	}

	// 分享页不应被搜索引擎收录，也不要通过 Referer 外泄令牌
	w.Header().Set("X-Robots-Tag", "noindex, nofollow")
	w.Header().Set("Referrer-Policy", "no-referrer")
	writeJSON(w, http.StatusOK, map[string]any{
		"title":     doc.Title,
		"filename":  doc.Filename,
		"content":   doc.Content,
		"size":      doc.Size,
		"updatedAt": doc.UpdatedAt,
	})
}

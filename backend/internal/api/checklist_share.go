package api

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"net/http"
	"regexp"
	"strings"

	"github.com/ww028/toolbox/backend/internal/store"
)

var checklistShareTokenPattern = regexp.MustCompile(`^[0-9a-f]{32}$`)

func newChecklistShareToken() (token, hash string, err error) {
	raw := make([]byte, 16)
	if _, err = rand.Read(raw); err != nil {
		return "", "", err
	}
	token = hex.EncodeToString(raw)
	sum := sha256.Sum256([]byte(token))
	return token, hex.EncodeToString(sum[:]), nil
}

// createChecklistShare 生成公开只读链接；重复调用轮换令牌，旧链接立即失效。
func (s *Server) createChecklistShare(w http.ResponseWriter, r *http.Request) {
	id, ok := parseChecklistID(w, r)
	if !ok {
		return
	}
	token, hash, err := newChecklistShareToken()
	if err != nil {
		writeServerError(w, err)
		return
	}
	if err := s.checklists.SetChecklistShareToken(r.Context(), ownerOf(r), id, hash); err != nil {
		writeChecklistError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"token": token,
		"path":  "/s/checklist/" + token,
	})
}

// revokeChecklistShare 撤销公开链接。
func (s *Server) revokeChecklistShare(w http.ResponseWriter, r *http.Request) {
	id, ok := parseChecklistID(w, r)
	if !ok {
		return
	}
	if err := s.checklists.SetChecklistShareToken(r.Context(), ownerOf(r), id, ""); err != nil {
		writeChecklistError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// getSharedChecklist 公开只读接口：链接本身是凭证，只返回清单定义。
func (s *Server) getSharedChecklist(w http.ResponseWriter, r *http.Request) {
	token := strings.TrimSpace(r.PathValue("token"))
	if !checklistShareTokenPattern.MatchString(token) {
		writeError(w, http.StatusNotFound, "not_found", "分享链接不存在或已失效")
		return
	}
	sum := sha256.Sum256([]byte(token))
	item, err := s.checklists.GetSharedChecklist(r.Context(), hex.EncodeToString(sum[:]))
	if err != nil {
		writeChecklistError(w, err)
		return
	}
	total, _ := store.ChecklistCounts(item.Groups, nil)
	groups := item.Groups
	if groups == nil {
		groups = []store.ChecklistGroup{}
	}
	// 分享页不收录，也不通过 Referer 外泄令牌
	w.Header().Set("X-Robots-Tag", "noindex, nofollow")
	w.Header().Set("Referrer-Policy", "no-referrer")
	writeJSON(w, http.StatusOK, map[string]any{
		"name":      item.Name,
		"groups":    groups,
		"itemCount": total,
	})
}

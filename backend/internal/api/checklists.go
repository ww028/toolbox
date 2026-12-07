package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/ww028/toolbox/backend/internal/store"
)

const (
	maxChecklistNameRunes = 64
	maxChecklistBodyBytes = 1 << 20
)

type checklistResponse struct {
	ID          int64                      `json:"id"`
	Name        string                     `json:"name"`
	Groups      []store.ChecklistGroup     `json:"groups"`
	Revision    int                        `json:"revision"`
	Checked     map[string]bool            `json:"checked"`
	StartedAt   *time.Time                 `json:"startedAt"`
	CreatedAt   time.Time                  `json:"createdAt"`
	UpdatedAt   time.Time                  `json:"updatedAt"`
	ItemCount   int                        `json:"itemCount"`
	PackedCount int                        `json:"packedCount"`
	LastRun     *store.ChecklistRunSummary `json:"lastRun"`
}

type checklistRequest struct {
	Name         string                 `json:"name"`
	Groups       []store.ChecklistGroup `json:"groups"`
	BaseRevision int                    `json:"baseRevision"`
}

type checklistStateRequest struct {
	Checked map[string]bool `json:"checked"`
}

func toChecklistResponse(item *store.Checklist) checklistResponse {
	total, packed := store.ChecklistCounts(item.Groups, item.Checked)
	checked := item.Checked
	if checked == nil {
		checked = map[string]bool{}
	}
	groups := item.Groups
	if groups == nil {
		groups = []store.ChecklistGroup{}
	}
	return checklistResponse{
		ID:          item.ID,
		Name:        item.Name,
		Groups:      groups,
		Revision:    item.Revision,
		Checked:     checked,
		StartedAt:   item.StartedAt,
		CreatedAt:   item.CreatedAt,
		UpdatedAt:   item.UpdatedAt,
		ItemCount:   total,
		PackedCount: packed,
		LastRun:     item.LastRun,
	}
}

func (s *Server) checklistsEnabled(w http.ResponseWriter) bool {
	if s.checklists == nil {
		writeError(w, http.StatusServiceUnavailable, "checklist_disabled", "清单功能未启用")
		return false
	}
	return true
}

func (s *Server) listChecklists(w http.ResponseWriter, r *http.Request) {
	if !s.checklistsEnabled(w) {
		return
	}
	items, err := s.checklists.ListChecklists(r.Context(), ownerOf(r))
	if err != nil {
		writeServerError(w, err)
		return
	}
	resp := make([]checklistResponse, 0, len(items))
	for i := range items {
		resp = append(resp, toChecklistResponse(&items[i]))
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": resp})
}

func (s *Server) getChecklist(w http.ResponseWriter, r *http.Request) {
	if !s.checklistsEnabled(w) {
		return
	}
	id, ok := parseChecklistID(w, r)
	if !ok {
		return
	}
	item, err := s.checklists.GetChecklist(r.Context(), ownerOf(r), id)
	if err != nil {
		writeChecklistError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, toChecklistResponse(item))
}

func (s *Server) createChecklist(w http.ResponseWriter, r *http.Request) {
	if !s.checklistsEnabled(w) {
		return
	}
	var body checklistRequest
	if !decodeChecklistBody(w, r, &body) {
		return
	}
	name, groups, err := normalizeChecklistDraft(body.Name, body.Groups)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_argument", err.Error())
		return
	}
	item, err := s.checklists.CreateChecklist(r.Context(), ownerOf(r), name, groups)
	if err != nil {
		writeServerError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, toChecklistResponse(item))
}

func (s *Server) updateChecklist(w http.ResponseWriter, r *http.Request) {
	if !s.checklistsEnabled(w) {
		return
	}
	id, ok := parseChecklistID(w, r)
	if !ok {
		return
	}
	var body checklistRequest
	if !decodeChecklistBody(w, r, &body) {
		return
	}
	if body.BaseRevision <= 0 {
		writeError(w, http.StatusBadRequest, "invalid_argument", "清单版本号不合法，请刷新后重试")
		return
	}
	name, groups, err := normalizeChecklistDraft(body.Name, body.Groups)
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_argument", err.Error())
		return
	}
	item, err := s.checklists.UpdateChecklist(r.Context(), ownerOf(r), id, name, groups, body.BaseRevision)
	if err != nil {
		writeChecklistError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, toChecklistResponse(item))
}

func (s *Server) deleteChecklist(w http.ResponseWriter, r *http.Request) {
	if !s.checklistsEnabled(w) {
		return
	}
	id, ok := parseChecklistID(w, r)
	if !ok {
		return
	}
	if err := s.checklists.DeleteChecklist(r.Context(), ownerOf(r), id); err != nil {
		writeChecklistError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) saveChecklistState(w http.ResponseWriter, r *http.Request) {
	if !s.checklistsEnabled(w) {
		return
	}
	id, ok := parseChecklistID(w, r)
	if !ok {
		return
	}
	var body checklistStateRequest
	if !decodeChecklistBody(w, r, &body) {
		return
	}
	item, err := s.checklists.SaveChecklistState(r.Context(), ownerOf(r), id, body.Checked)
	if err != nil {
		writeChecklistError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, toChecklistResponse(item))
}

func (s *Server) resetChecklistState(w http.ResponseWriter, r *http.Request) {
	if !s.checklistsEnabled(w) {
		return
	}
	id, ok := parseChecklistID(w, r)
	if !ok {
		return
	}
	if err := s.checklists.ResetChecklistState(r.Context(), ownerOf(r), id); err != nil {
		writeChecklistError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) completeChecklist(w http.ResponseWriter, r *http.Request) {
	if !s.checklistsEnabled(w) {
		return
	}
	id, ok := parseChecklistID(w, r)
	if !ok {
		return
	}
	run, err := s.checklists.CompleteChecklist(r.Context(), ownerOf(r), id)
	if err != nil {
		writeChecklistError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, run)
}

func (s *Server) listChecklistRuns(w http.ResponseWriter, r *http.Request) {
	if !s.checklistsEnabled(w) {
		return
	}
	id, ok := parseChecklistID(w, r)
	if !ok {
		return
	}
	items, err := s.checklists.ListChecklistRuns(r.Context(), ownerOf(r), id)
	if err != nil {
		writeServerError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (s *Server) deleteChecklistRun(w http.ResponseWriter, r *http.Request) {
	if !s.checklistsEnabled(w) {
		return
	}
	id, ok := parseChecklistID(w, r)
	if !ok {
		return
	}
	runID, err := strconv.ParseInt(strings.TrimSpace(r.PathValue("runId")), 10, 64)
	if err != nil || runID <= 0 {
		writeError(w, http.StatusBadRequest, "invalid_argument", "历史记录 ID 不合法")
		return
	}
	if err := s.checklists.DeleteChecklistRun(r.Context(), ownerOf(r), id, runID); err != nil {
		writeChecklistError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func parseChecklistID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(strings.TrimSpace(r.PathValue("id")), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid_argument", "清单 ID 不合法")
		return 0, false
	}
	return id, true
}

func decodeChecklistBody(w http.ResponseWriter, r *http.Request, dst any) bool {
	if err := json.NewDecoder(io.LimitReader(r.Body, maxChecklistBodyBytes)).Decode(dst); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_argument", "请求体需为合法 JSON")
		return false
	}
	return true
}

func writeChecklistError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, "not_found", "清单不存在")
	case errors.Is(err, store.ErrConflict):
		writeError(w, http.StatusConflict, "conflict", "清单已被其他页面修改，请刷新后重试")
	default:
		writeServerError(w, err)
	}
}

// normalizeChecklistDraft 统一去空格并校验名称、物品 ID 与名称。
func normalizeChecklistDraft(name string, groups []store.ChecklistGroup) (string, []store.ChecklistGroup, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return "", nil, fmt.Errorf("清单名称不能为空")
	}
	if utf8.RuneCountInString(name) > maxChecklistNameRunes {
		return "", nil, fmt.Errorf("清单名称不能超过 %d 个字符", maxChecklistNameRunes)
	}

	out := make([]store.ChecklistGroup, 0, len(groups))
	seen := make(map[string]struct{})
	for groupIndex, group := range groups {
		groupName := strings.TrimSpace(group.Name)
		if groupName == "" {
			return "", nil, fmt.Errorf("第 %d 个分组的名称不能为空", groupIndex+1)
		}
		items := make([]store.ChecklistItem, 0, len(group.Items))
		for itemIndex, item := range group.Items {
			itemName := strings.TrimSpace(item.Name)
			if itemName == "" {
				return "", nil, fmt.Errorf("分组「%s」的第 %d 个物品名称不能为空", groupName, itemIndex+1)
			}
			itemID := strings.TrimSpace(item.ID)
			if itemID == "" {
				return "", nil, fmt.Errorf("分组「%s」的第 %d 个物品缺少 ID", groupName, itemIndex+1)
			}
			if _, exists := seen[itemID]; exists {
				return "", nil, fmt.Errorf("物品「%s」的 ID 重复", itemName)
			}
			seen[itemID] = struct{}{}
			items = append(items, store.ChecklistItem{
				ID:   itemID,
				Name: itemName,
				Qty:  strings.TrimSpace(item.Qty),
				Note: strings.TrimSpace(item.Note),
			})
		}
		out = append(out, store.ChecklistGroup{
			ID:    strings.TrimSpace(group.ID),
			Name:  groupName,
			Items: items,
		})
	}
	return name, out, nil
}

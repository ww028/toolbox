package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

// ChecklistItem 是清单中的一个物品。
type ChecklistItem struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Qty  string `json:"qty,omitempty"`
	Note string `json:"note,omitempty"`
}

// ChecklistGroup 是物品分组，例如「证件」「衣物」。
type ChecklistGroup struct {
	ID    string          `json:"id"`
	Name  string          `json:"name"`
	Items []ChecklistItem `json:"items"`
}

// Checklist 是一个场景清单及其当前检查状态。
type Checklist struct {
	ID        int64
	Owner     string
	Name      string
	Groups    []ChecklistGroup
	Checked   map[string]bool
	StartedAt *time.Time
	Revision  int
	CreatedAt time.Time
	UpdatedAt time.Time
	// LastRun 只在列表查询里填充，用于卡片展示上次检查摘要。
	LastRun *ChecklistRunSummary
}

// ChecklistRunSummary 是历史记录的摘要。
type ChecklistRunSummary struct {
	ID             int64     `json:"id"`
	CompletedAt    time.Time `json:"completedAt"`
	Total          int       `json:"total"`
	Packed         int       `json:"packed"`
	UncheckedCount int       `json:"uncheckedCount"`
}

// UncheckedItem 是完成检查时未勾选的物品快照。
type UncheckedItem struct {
	GroupName string `json:"groupName"`
	ItemName  string `json:"itemName"`
	Qty       string `json:"qty,omitempty"`
}

// ChecklistRun 是一次完成检查的只读历史。
type ChecklistRun struct {
	ChecklistRunSummary
	ChecklistID   int64           `json:"checklistId"`
	ChecklistName string          `json:"checklistName"`
	StartedAt     *time.Time      `json:"startedAt"`
	Unchecked     []UncheckedItem `json:"unchecked"`
}

type checklistPayload struct {
	Version int              `json:"version"`
	Groups  []ChecklistGroup `json:"groups"`
}

type checklistState struct {
	Checked map[string]bool `json:"checked"`
}

type checklistSnapshot struct {
	Unchecked []UncheckedItem `json:"unchecked"`
}

// ChecklistStore 是清单数据访问接口，MySQL 实现见本文件。
type ChecklistStore interface {
	ListChecklists(ctx context.Context, owner string) ([]Checklist, error)
	GetChecklist(ctx context.Context, owner string, id int64) (*Checklist, error)
	CreateChecklist(ctx context.Context, owner, name string, groups []ChecklistGroup) (*Checklist, error)
	UpdateChecklist(ctx context.Context, owner string, id int64, name string, groups []ChecklistGroup, baseRevision int) (*Checklist, error)
	DeleteChecklist(ctx context.Context, owner string, id int64) error
	SaveChecklistState(ctx context.Context, owner string, id int64, checked map[string]bool) (*Checklist, error)
	ResetChecklistState(ctx context.Context, owner string, id int64) error
	CompleteChecklist(ctx context.Context, owner string, id int64) (*ChecklistRun, error)
	ListChecklistRuns(ctx context.Context, owner string, checklistID int64) ([]ChecklistRun, error)
	DeleteChecklistRun(ctx context.Context, owner string, checklistID, runID int64) error
	SetChecklistShareToken(ctx context.Context, owner string, id int64, hash string) error
	GetSharedChecklist(ctx context.Context, hash string) (*Checklist, error)
}

// ChecklistCounts 统计物品总数与已勾选数；未知 ID 不参与统计。
func ChecklistCounts(groups []ChecklistGroup, checked map[string]bool) (total, packed int) {
	for _, group := range groups {
		for _, item := range group.Items {
			total++
			if checked[item.ID] {
				packed++
			}
		}
	}
	return total, packed
}

// ChecklistUnchecked 返回未勾选物品的快照，用于完成检查与历史展示。
func ChecklistUnchecked(groups []ChecklistGroup, checked map[string]bool) []UncheckedItem {
	out := make([]UncheckedItem, 0)
	for _, group := range groups {
		for _, item := range group.Items {
			if !checked[item.ID] {
				out = append(out, UncheckedItem{GroupName: group.Name, ItemName: item.Name, Qty: item.Qty})
			}
		}
	}
	return out
}

// sanitizeChecked 只保留当前清单里存在且为 true 的物品 ID。
func sanitizeChecked(groups []ChecklistGroup, checked map[string]bool) map[string]bool {
	known := make(map[string]struct{})
	for _, group := range groups {
		for _, item := range group.Items {
			known[item.ID] = struct{}{}
		}
	}
	out := make(map[string]bool, len(checked))
	for id, value := range checked {
		if !value {
			continue
		}
		if _, ok := known[id]; ok {
			out[id] = true
		}
	}
	return out
}

func normalizeChecklistGroups(groups []ChecklistGroup) []ChecklistGroup {
	if groups == nil {
		return []ChecklistGroup{}
	}
	out := make([]ChecklistGroup, len(groups))
	for i, group := range groups {
		if group.Items == nil {
			group.Items = []ChecklistItem{}
		}
		out[i] = group
	}
	return out
}

func decodeChecklistGroups(raw []byte) ([]ChecklistGroup, error) {
	if len(raw) == 0 {
		return []ChecklistGroup{}, nil
	}
	var payload checklistPayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		return nil, err
	}
	return normalizeChecklistGroups(payload.Groups), nil
}

// decodeChecklistChecked 对损坏的状态保持宽容：返回空状态而不是让整页失败。
func decodeChecklistChecked(raw []byte) map[string]bool {
	if len(raw) == 0 {
		return map[string]bool{}
	}
	var state checklistState
	if err := json.Unmarshal(raw, &state); err != nil || state.Checked == nil {
		return map[string]bool{}
	}
	return state.Checked
}

func encodeChecklistPayload(groups []ChecklistGroup) ([]byte, error) {
	return json.Marshal(checklistPayload{Version: 1, Groups: normalizeChecklistGroups(groups)})
}

func uncheckedCount(raw []byte) int {
	if len(raw) == 0 {
		return 0
	}
	var snapshot checklistSnapshot
	if err := json.Unmarshal(raw, &snapshot); err != nil {
		return 0
	}
	return len(snapshot.Unchecked)
}

func decodeChecklistSnapshot(raw []byte) []UncheckedItem {
	if len(raw) == 0 {
		return []UncheckedItem{}
	}
	var snapshot checklistSnapshot
	if err := json.Unmarshal(raw, &snapshot); err != nil || snapshot.Unchecked == nil {
		return []UncheckedItem{}
	}
	return snapshot.Unchecked
}

func (m *MySQL) ListChecklists(ctx context.Context, owner string) ([]Checklist, error) {
	rows, err := m.db.QueryContext(ctx, `
		SELECT c.id, c.owner, c.name, c.payload, c.state, c.state_started_at, c.revision, c.created_at, c.updated_at,
		       r.id, r.completed_at, r.total, r.packed, r.snapshot
		FROM checklist c
		LEFT JOIN checklist_run r ON r.id = (
			SELECT id FROM checklist_run WHERE checklist_id = c.id AND owner = c.owner ORDER BY id DESC LIMIT 1
		)
		WHERE c.owner = ?
		ORDER BY c.updated_at DESC, c.id DESC`, owner)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]Checklist, 0)
	for rows.Next() {
		var item Checklist
		var payload, state []byte
		var started sql.NullTime
		var runID sql.NullInt64
		var runCompleted sql.NullTime
		var runTotal, runPacked sql.NullInt64
		var runSnapshot []byte
		if err := rows.Scan(&item.ID, &item.Owner, &item.Name, &payload, &state, &started,
			&item.Revision, &item.CreatedAt, &item.UpdatedAt,
			&runID, &runCompleted, &runTotal, &runPacked, &runSnapshot); err != nil {
			return nil, err
		}
		if item.Groups, err = decodeChecklistGroups(payload); err != nil {
			return nil, err
		}
		item.Checked = decodeChecklistChecked(state)
		if started.Valid {
			t := started.Time
			item.StartedAt = &t
		}
		if runID.Valid {
			item.LastRun = &ChecklistRunSummary{
				ID:             runID.Int64,
				CompletedAt:    runCompleted.Time,
				Total:          int(runTotal.Int64),
				Packed:         int(runPacked.Int64),
				UncheckedCount: uncheckedCount(runSnapshot),
			}
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (m *MySQL) GetChecklist(ctx context.Context, owner string, id int64) (*Checklist, error) {
	var item Checklist
	var payload, state []byte
	var started sql.NullTime
	err := m.db.QueryRowContext(ctx, `
		SELECT id, owner, name, payload, state, state_started_at, revision, created_at, updated_at
		FROM checklist WHERE id = ? AND owner = ?`, id, owner).
		Scan(&item.ID, &item.Owner, &item.Name, &payload, &state, &started,
			&item.Revision, &item.CreatedAt, &item.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if item.Groups, err = decodeChecklistGroups(payload); err != nil {
		return nil, err
	}
	item.Checked = decodeChecklistChecked(state)
	if started.Valid {
		t := started.Time
		item.StartedAt = &t
	}

	var runID int64
	var runCompleted time.Time
	var runTotal, runPacked int
	var runSnapshot []byte
	err = m.db.QueryRowContext(ctx, `
		SELECT id, completed_at, total, packed, snapshot FROM checklist_run
		WHERE checklist_id = ? AND owner = ? ORDER BY id DESC LIMIT 1`, id, owner).
		Scan(&runID, &runCompleted, &runTotal, &runPacked, &runSnapshot)
	if err == nil {
		item.LastRun = &ChecklistRunSummary{
			ID:             runID,
			CompletedAt:    runCompleted,
			Total:          runTotal,
			Packed:         runPacked,
			UncheckedCount: uncheckedCount(runSnapshot),
		}
	} else if !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	return &item, nil
}

func (m *MySQL) CreateChecklist(ctx context.Context, owner, name string, groups []ChecklistGroup) (*Checklist, error) {
	payload, err := encodeChecklistPayload(groups)
	if err != nil {
		return nil, err
	}
	res, err := m.db.ExecContext(ctx,
		`INSERT INTO checklist(owner, name, payload) VALUES(?, ?, ?)`, owner, name, payload)
	if err != nil {
		return nil, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return nil, err
	}
	return m.GetChecklist(ctx, owner, id)
}

func (m *MySQL) UpdateChecklist(ctx context.Context, owner string, id int64, name string, groups []ChecklistGroup, baseRevision int) (*Checklist, error) {
	payload, err := encodeChecklistPayload(groups)
	if err != nil {
		return nil, err
	}
	res, err := m.db.ExecContext(ctx, `
		UPDATE checklist SET name = ?, payload = ?, revision = revision + 1
		WHERE id = ? AND owner = ? AND revision = ?`, name, payload, id, owner, baseRevision)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		if _, err := m.GetChecklist(ctx, owner, id); errors.Is(err, ErrNotFound) {
			return nil, ErrNotFound
		}
		return nil, ErrConflict
	}
	return m.GetChecklist(ctx, owner, id)
}

func (m *MySQL) DeleteChecklist(ctx context.Context, owner string, id int64) error {
	tx, err := m.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	res, err := tx.ExecContext(ctx, `DELETE FROM checklist WHERE id = ? AND owner = ?`, id, owner)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM checklist_run WHERE checklist_id = ? AND owner = ?`, id, owner); err != nil {
		return err
	}
	return tx.Commit()
}

func (m *MySQL) SaveChecklistState(ctx context.Context, owner string, id int64, checked map[string]bool) (*Checklist, error) {
	item, err := m.GetChecklist(ctx, owner, id)
	if err != nil {
		return nil, err
	}
	state, err := json.Marshal(checklistState{Checked: sanitizeChecked(item.Groups, checked)})
	if err != nil {
		return nil, err
	}
	if _, err := m.db.ExecContext(ctx, `
		UPDATE checklist SET state = ?, state_started_at = COALESCE(state_started_at, CURRENT_TIMESTAMP)
		WHERE id = ? AND owner = ?`, state, id, owner); err != nil {
		return nil, err
	}
	return m.GetChecklist(ctx, owner, id)
}

func (m *MySQL) ResetChecklistState(ctx context.Context, owner string, id int64) error {
	if _, err := m.GetChecklist(ctx, owner, id); err != nil {
		return err
	}
	_, err := m.db.ExecContext(ctx,
		`UPDATE checklist SET state = NULL, state_started_at = NULL WHERE id = ? AND owner = ?`, id, owner)
	return err
}

func (m *MySQL) CompleteChecklist(ctx context.Context, owner string, id int64) (*ChecklistRun, error) {
	tx, err := m.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var name string
	var payload, state []byte
	var started sql.NullTime
	err = tx.QueryRowContext(ctx, `
		SELECT name, payload, state, state_started_at FROM checklist
		WHERE id = ? AND owner = ? FOR UPDATE`, id, owner).
		Scan(&name, &payload, &state, &started)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}

	groups, err := decodeChecklistGroups(payload)
	if err != nil {
		return nil, err
	}
	checked := decodeChecklistChecked(state)
	total, packed := ChecklistCounts(groups, checked)
	unchecked := ChecklistUnchecked(groups, checked)
	snapshot, err := json.Marshal(checklistSnapshot{Unchecked: unchecked})
	if err != nil {
		return nil, err
	}

	completedAt := time.Now().Truncate(time.Second)
	var startedAt any
	if started.Valid {
		startedAt = started.Time
	}
	res, err := tx.ExecContext(ctx, `
		INSERT INTO checklist_run(checklist_id, owner, name, started_at, completed_at, total, packed, snapshot)
		VALUES(?, ?, ?, ?, ?, ?, ?, ?)`,
		id, owner, name, startedAt, completedAt, total, packed, snapshot)
	if err != nil {
		return nil, err
	}
	runID, err := res.LastInsertId()
	if err != nil {
		return nil, err
	}
	if _, err := tx.ExecContext(ctx,
		`UPDATE checklist SET state = NULL, state_started_at = NULL WHERE id = ? AND owner = ?`, id, owner); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}

	var startedPtr *time.Time
	if started.Valid {
		t := started.Time
		startedPtr = &t
	}
	return &ChecklistRun{
		ChecklistRunSummary: ChecklistRunSummary{
			ID:             runID,
			CompletedAt:    completedAt,
			Total:          total,
			Packed:         packed,
			UncheckedCount: len(unchecked),
		},
		ChecklistID:   id,
		ChecklistName: name,
		StartedAt:     startedPtr,
		Unchecked:     unchecked,
	}, nil
}

func (m *MySQL) ListChecklistRuns(ctx context.Context, owner string, checklistID int64) ([]ChecklistRun, error) {
	rows, err := m.db.QueryContext(ctx, `
		SELECT id, checklist_id, name, started_at, completed_at, total, packed, snapshot
		FROM checklist_run WHERE checklist_id = ? AND owner = ? ORDER BY id DESC`, checklistID, owner)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]ChecklistRun, 0)
	for rows.Next() {
		var run ChecklistRun
		var started sql.NullTime
		var snapshot []byte
		if err := rows.Scan(&run.ID, &run.ChecklistID, &run.ChecklistName, &started,
			&run.CompletedAt, &run.Total, &run.Packed, &snapshot); err != nil {
			return nil, err
		}
		if started.Valid {
			t := started.Time
			run.StartedAt = &t
		}
		run.Unchecked = decodeChecklistSnapshot(snapshot)
		run.UncheckedCount = len(run.Unchecked)
		items = append(items, run)
	}
	return items, rows.Err()
}

func (m *MySQL) DeleteChecklistRun(ctx context.Context, owner string, checklistID, runID int64) error {
	res, err := m.db.ExecContext(ctx,
		`DELETE FROM checklist_run WHERE id = ? AND checklist_id = ? AND owner = ?`, runID, checklistID, owner)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

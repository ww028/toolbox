package store

import (
	"context"
	"database/sql"
	"errors"

	"github.com/go-sql-driver/mysql"
)

// SetChecklistShareToken 写入或撤销清单分享令牌；空串写入 NULL，撤销后旧链接立即失效。
func (m *MySQL) SetChecklistShareToken(ctx context.Context, owner string, id int64, hash string) error {
	var value any
	if hash != "" {
		value = hash
	}
	res, err := m.db.ExecContext(ctx,
		`UPDATE checklist SET share_token_hash = ? WHERE id = ? AND owner = ?`, value, id, owner)
	if err != nil {
		var myErr *mysql.MySQLError
		if errors.As(err, &myErr) && myErr.Number == 1062 {
			return ErrConflict
		}
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		if _, err := m.GetChecklist(ctx, owner, id); err != nil {
			return err
		}
	}
	return nil
}

// GetSharedChecklist 按令牌哈希读取清单定义，跳过归属校验；只返回分组与物品，不含勾选与历史。
func (m *MySQL) GetSharedChecklist(ctx context.Context, hash string) (*Checklist, error) {
	var item Checklist
	var payload []byte
	err := m.db.QueryRowContext(ctx, `
		SELECT id, owner, name, payload, revision, created_at, updated_at
		FROM checklist
		WHERE share_token_hash = ? AND share_token_hash <> ''`, hash).
		Scan(&item.ID, &item.Owner, &item.Name, &payload, &item.Revision, &item.CreatedAt, &item.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if item.Groups, err = decodeChecklistGroups(payload); err != nil {
		return nil, err
	}
	return &item, nil
}

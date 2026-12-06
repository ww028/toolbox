package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
)

// ErrDuplicate 表示白名单里已经有同样的条目。
var ErrDuplicate = errors.New("store: duplicate")

// AllowEntry 是一条登录白名单，要么是精确邮箱，要么是整个域名。
type AllowEntry struct {
	ID        int64  `json:"id"`
	Pattern   string `json:"pattern"`
	Kind      string `json:"kind"`
	Note      string `json:"note"`
	CreatedAt string `json:"createdAt"`
}

// AllowlistStore 是登录白名单的读写接口。
type AllowlistStore interface {
	ListAllowlist(ctx context.Context) ([]AllowEntry, error)
	AddAllowlist(ctx context.Context, pattern, kind, note string) (AllowEntry, error)
	DeleteAllowlist(ctx context.Context, id int64) error
	CheckLogin(ctx context.Context, email string) (allowed bool, active bool)
}

// ListAllowlist 返回全部条目，按加入时间倒序。
func (m *MySQL) ListAllowlist(ctx context.Context) ([]AllowEntry, error) {
	rows, err := m.db.QueryContext(ctx,
		`SELECT id, pattern, kind, note, DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') FROM login_allowlist ORDER BY id DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]AllowEntry, 0, 16)
	for rows.Next() {
		var item AllowEntry
		if err := rows.Scan(&item.ID, &item.Pattern, &item.Kind, &item.Note, &item.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

// AddAllowlist 写入一条白名单；pattern 视作唯一键。
func (m *MySQL) AddAllowlist(ctx context.Context, pattern, kind, note string) (AllowEntry, error) {
	res, err := m.db.ExecContext(ctx,
		`INSERT INTO login_allowlist(pattern, kind, note) VALUES(?, ?, ?)`, pattern, kind, note)
	if err != nil {
		// 唯一键冲突不引入驱动私有错误码，按文案判断即可
		if strings.Contains(err.Error(), "Duplicate entry") {
			return AllowEntry{}, ErrDuplicate
		}
		return AllowEntry{}, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return AllowEntry{}, err
	}
	item := AllowEntry{ID: id, Pattern: pattern, Kind: kind, Note: note}
	err = m.db.QueryRowContext(ctx,
		`SELECT DATE_FORMAT(created_at, '%Y-%m-%d %H:%i') FROM login_allowlist WHERE id = ?`, id).Scan(&item.CreatedAt)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return AllowEntry{}, err
	}
	return item, nil
}

// DeleteAllowlist 删除一条；不存在时返回 ErrNotFound。
func (m *MySQL) DeleteAllowlist(ctx context.Context, id int64) error {
	res, err := m.db.ExecContext(ctx, `DELETE FROM login_allowlist WHERE id = ?`, id)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}

// CheckLogin 判断邮箱是否命中库里的白名单，并告知名单是否启用（有任意条目）。
//
// 表很小（人工维护几十条），全量取回在 Go 里比对，比拼 LIKE 更不容易出意外：
// 域名条目要匹配 "a@b.com" 的 "b.com"，用 SQL 写就得防通配符注入。
func (m *MySQL) CheckLogin(ctx context.Context, email string) (bool, bool) {
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()

	rows, err := m.db.QueryContext(ctx, `SELECT pattern, kind FROM login_allowlist`)
	if err != nil {
		// 名单查不动时按「未启用」处理：env 白名单仍然生效，不会把所有人挡在门外
		return false, false
	}
	defer rows.Close()

	active := false
	for rows.Next() {
		var pattern, kind string
		if err := rows.Scan(&pattern, &kind); err != nil {
			continue
		}
		active = true
		if kind == "domain" {
			if strings.HasSuffix(email, "@"+pattern) {
				return true, true
			}
			continue
		}
		if pattern == email {
			return true, true
		}
	}
	return false, active
}

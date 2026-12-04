package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// Transfer 是一次「文件中转」上传的元数据；文件本体放在 TRANSFER_DIR。
type Transfer struct {
	ID        int64     `json:"id"`
	Owner     string    `json:"-"`
	Token     string    `json:"token"`
	Filename  string    `json:"filename"`
	Mime      string    `json:"mime"`
	Size      int64     `json:"size"`
	CreatedAt time.Time `json:"createdAt"`
	ExpiresAt time.Time `json:"expiresAt"`
}

type TransferStore interface {
	CreateTransfer(context.Context, Transfer) (Transfer, error)
	ListTransfers(context.Context, string, time.Time) ([]Transfer, error)
	GetTransfer(context.Context, string, time.Time) (*Transfer, error)
	// DeleteTransfer 返回被删除记录的 token，调用方据此删除磁盘文件。
	DeleteTransfer(context.Context, string, int64) (string, error)
	// DeleteExpiredTransfers 返回已删除记录的 token 列表。
	DeleteExpiredTransfers(context.Context, time.Time) ([]string, error)
}

func (m *MySQL) CreateTransfer(ctx context.Context, item Transfer) (Transfer, error) {
	res, err := m.db.ExecContext(ctx,
		`INSERT INTO transfer_file(owner,token,filename,mime,size,expires_at) VALUES(?,?,?,?,?,?)`,
		item.Owner, item.Token, item.Filename, item.Mime, item.Size, item.ExpiresAt)
	if err != nil {
		return Transfer{}, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return Transfer{}, err
	}
	item.ID = id
	item.CreatedAt = time.Now()
	return item, nil
}

func (m *MySQL) ListTransfers(ctx context.Context, owner string, now time.Time) ([]Transfer, error) {
	rows, err := m.db.QueryContext(ctx,
		`SELECT id, token, filename, mime, size, created_at, expires_at
		 FROM transfer_file WHERE owner=? AND expires_at>? ORDER BY id DESC`, owner, now)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := []Transfer{}
	for rows.Next() {
		var item Transfer
		item.Owner = owner
		if err := rows.Scan(&item.ID, &item.Token, &item.Filename, &item.Mime, &item.Size, &item.CreatedAt, &item.ExpiresAt); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (m *MySQL) GetTransfer(ctx context.Context, token string, now time.Time) (*Transfer, error) {
	var item Transfer
	err := m.db.QueryRowContext(ctx,
		`SELECT id, owner, token, filename, mime, size, created_at, expires_at
		 FROM transfer_file WHERE token=? AND expires_at>?`, token, now).
		Scan(&item.ID, &item.Owner, &item.Token, &item.Filename, &item.Mime, &item.Size, &item.CreatedAt, &item.ExpiresAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &item, nil
}

func (m *MySQL) DeleteTransfer(ctx context.Context, owner string, id int64) (string, error) {
	var token string
	err := m.db.QueryRowContext(ctx,
		`SELECT token FROM transfer_file WHERE id=? AND owner=?`, id, owner).Scan(&token)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	if _, err := m.db.ExecContext(ctx, `DELETE FROM transfer_file WHERE id=? AND owner=?`, id, owner); err != nil {
		return "", err
	}
	return token, nil
}

func (m *MySQL) DeleteExpiredTransfers(ctx context.Context, now time.Time) ([]string, error) {
	rows, err := m.db.QueryContext(ctx, `SELECT token FROM transfer_file WHERE expires_at<=?`, now)
	if err != nil {
		return nil, err
	}
	tokens := []string{}
	for rows.Next() {
		var token string
		if err := rows.Scan(&token); err != nil {
			rows.Close()
			return nil, err
		}
		tokens = append(tokens, token)
	}
	if err := rows.Close(); err != nil {
		return nil, err
	}
	if len(tokens) == 0 {
		return tokens, nil
	}
	if _, err := m.db.ExecContext(ctx, `DELETE FROM transfer_file WHERE expires_at<=?`, now); err != nil {
		return nil, err
	}
	return tokens, nil
}

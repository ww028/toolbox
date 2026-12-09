package store

import (
	"context"
	"database/sql"
	"errors"
)

// UserAIKey 是账号个人 AI Key 的密文记录。
type UserAIKey struct {
	Ciphertext string
	Nonce      string
}

// UserAIKeyStore 只负责密文的读写；加解密在 API 层完成。
type UserAIKeyStore interface {
	GetUserAIKey(ctx context.Context, uid string) (*UserAIKey, error)
	SetUserAIKey(ctx context.Context, uid, ciphertext, nonce string) error
	DeleteUserAIKey(ctx context.Context, uid string) error
}

func (m *MySQL) GetUserAIKey(ctx context.Context, uid string) (*UserAIKey, error) {
	var record UserAIKey
	err := m.db.QueryRowContext(ctx,
		`SELECT ciphertext, nonce FROM account_ai_key WHERE uid = ?`, uid).
		Scan(&record.Ciphertext, &record.Nonce)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &record, nil
}

func (m *MySQL) SetUserAIKey(ctx context.Context, uid, ciphertext, nonce string) error {
	_, err := m.db.ExecContext(ctx,
		`INSERT INTO account_ai_key (uid, ciphertext, nonce) VALUES (?, ?, ?)
		 ON DUPLICATE KEY UPDATE ciphertext = VALUES(ciphertext), nonce = VALUES(nonce)`,
		uid, ciphertext, nonce)
	return err
}

func (m *MySQL) DeleteUserAIKey(ctx context.Context, uid string) error {
	_, err := m.db.ExecContext(ctx, `DELETE FROM account_ai_key WHERE uid = ?`, uid)
	return err
}

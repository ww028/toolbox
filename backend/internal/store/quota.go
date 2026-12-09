package store

import (
	"context"
	"database/sql"
	"errors"
	"time"
)

// DefaultQuotaBytes 没有单独配额的账号一律按这个值算存储上限。
const DefaultQuotaBytes int64 = 200 << 20

// Usage 是一个账号的存储占用快照，全部按字节实时汇总。
type Usage struct {
	QuotaBytes    int64 `json:"quotaBytes"`
	UsedBytes     int64 `json:"usedBytes"`
	DocumentBytes int64 `json:"documentBytes"`
	ImageBytes    int64 `json:"imageBytes"`
	VersionBytes  int64 `json:"versionBytes"`
	EbookBytes    int64 `json:"ebookBytes"`
	DocumentCount int   `json:"documentCount"`
	ImageCount    int   `json:"imageCount"`
	VersionCount  int   `json:"versionCount"`
	EbookCount    int   `json:"ebookCount"`
}

// Account 是管理后台的账号视图。
type Account struct {
	UID         string    `json:"uid"`
	Email       string    `json:"email"`
	Role        string    `json:"role"`
	CreatedAt   time.Time `json:"createdAt"`
	LastLoginAt time.Time `json:"lastLoginAt"`
	Usage
}

// QuotaStore 负责存储用量的统计与配额的读写。
//
// 用量不做账本累加：上传路径有多处（文档 / 原图 / 版本 / 电子书），
// 任何一处漏记都会永久漂移，而实时 SUM 只扫索引与 bytes 列，成本可忽略。
type QuotaStore interface {
	UsageOf(ctx context.Context, uid string, defaultQuota int64) (Usage, error)
	SetQuota(ctx context.Context, uid string, quotaBytes int64) error
	RoleOf(ctx context.Context, uid string) (string, error)
	SetRole(ctx context.Context, uid, role string) error
	PromoteAdmin(ctx context.Context, uid string) error
	ListAccounts(ctx context.Context, q string, offset, limit int) ([]Account, int, error)
}

const usageQuery = `
SELECT
  COALESCE((SELECT SUM(size)  FROM document      WHERE owner = ?), 0),
  COALESCE((SELECT COUNT(1)   FROM document      WHERE owner = ?), 0),
  COALESCE((SELECT SUM(bytes) FROM image_library WHERE owner = ?), 0),
  COALESCE((SELECT COUNT(1)   FROM image_library WHERE owner = ?), 0),
  COALESCE((SELECT SUM(v.bytes) FROM image_version v
              JOIN image_library i ON i.id = v.image_id WHERE i.owner = ?), 0),
  COALESCE((SELECT COUNT(1) FROM image_version v
              JOIN image_library i ON i.id = v.image_id WHERE i.owner = ?), 0),
  COALESCE((SELECT SUM(bytes) FROM ebook_library WHERE owner = ?), 0),
  COALESCE((SELECT COUNT(1)  FROM ebook_library WHERE owner = ?), 0)`

func (m *MySQL) UsageOf(ctx context.Context, uid string, defaultQuota int64) (Usage, error) {
	if defaultQuota <= 0 {
		defaultQuota = DefaultQuotaBytes
	}
	var u Usage
	err := m.db.QueryRowContext(ctx, usageQuery, uid, uid, uid, uid, uid, uid, uid, uid).Scan(
		&u.DocumentBytes, &u.DocumentCount,
		&u.ImageBytes, &u.ImageCount,
		&u.VersionBytes, &u.VersionCount,
		&u.EbookBytes, &u.EbookCount,
	)
	if err != nil {
		return u, err
	}
	u.UseBytes()
	u.QuotaBytes = defaultQuota

	var override int64
	err = m.db.QueryRowContext(ctx, `SELECT quota_bytes FROM account_quota WHERE uid = ?`, uid).Scan(&override)
	if err == nil {
		if override > 0 {
			u.QuotaBytes = override
		}
	} else if !errors.Is(err, sql.ErrNoRows) {
		// 没有覆盖行是正常情况，保留默认配额；其他错误要暴露
		return u, err
	}
	return u, nil
}

// UseBytes 把四段字节合起来；单独拆出来方便测试与调用方复用。
func (u *Usage) UseBytes() {
	u.UsedBytes = u.DocumentBytes + u.ImageBytes + u.VersionBytes + u.EbookBytes
}

func (m *MySQL) SetQuota(ctx context.Context, uid string, quotaBytes int64) error {
	_, err := m.db.ExecContext(ctx,
		`INSERT INTO account_quota(uid, quota_bytes) VALUES(?, ?)
		 ON DUPLICATE KEY UPDATE quota_bytes = VALUES(quota_bytes)`,
		uid, quotaBytes)
	return err
}

func (m *MySQL) RoleOf(ctx context.Context, uid string) (string, error) {
	var role string
	err := m.db.QueryRowContext(ctx, `SELECT role FROM account WHERE uid = ?`, uid).Scan(&role)
	if errors.Is(err, sql.ErrNoRows) {
		return "member", nil
	}
	return role, err
}

func (m *MySQL) SetRole(ctx context.Context, uid, role string) error {
	_, err := m.db.ExecContext(ctx, `UPDATE account SET role = ? WHERE uid = ?`, role, uid)
	return err
}

// PromoteAdmin 只升不降：ADMIN_EMAILS 里删掉某个邮箱时，不会连带撤权。
func (m *MySQL) PromoteAdmin(ctx context.Context, uid string) error {
	_, err := m.db.ExecContext(ctx,
		`UPDATE account SET role = 'admin' WHERE uid = ? AND role <> 'admin'`, uid)
	return err
}

func (m *MySQL) ListAccounts(ctx context.Context, q string, offset, limit int) ([]Account, int, error) {
	like := "%" + q + "%"
	var total int
	if err := m.db.QueryRowContext(ctx,
		`SELECT COUNT(1) FROM account WHERE (? = '' OR email LIKE ?)`, q, like).Scan(&total); err != nil {
		return nil, 0, err
	}

	rows, err := m.db.QueryContext(ctx, `
SELECT a.uid, a.email, a.role, a.created_at, a.last_login_at,
       COALESCE(q.quota_bytes, 0),
       COALESCE((SELECT SUM(size)  FROM document      WHERE owner = a.uid), 0),
       COALESCE((SELECT COUNT(1)   FROM document      WHERE owner = a.uid), 0),
       COALESCE((SELECT SUM(bytes) FROM image_library WHERE owner = a.uid), 0),
       COALESCE((SELECT COUNT(1)   FROM image_library WHERE owner = a.uid), 0),
       COALESCE((SELECT SUM(v.bytes) FROM image_version v
                   JOIN image_library i ON i.id = v.image_id WHERE i.owner = a.uid), 0),
       COALESCE((SELECT COUNT(1) FROM image_version v
                   JOIN image_library i ON i.id = v.image_id WHERE i.owner = a.uid), 0),
       COALESCE((SELECT SUM(bytes) FROM ebook_library WHERE owner = a.uid), 0),
       COALESCE((SELECT COUNT(1)  FROM ebook_library WHERE owner = a.uid), 0)
FROM account a
LEFT JOIN account_quota q ON q.uid = a.uid
WHERE (? = '' OR a.email LIKE ?)
ORDER BY a.created_at DESC, a.uid
LIMIT ? OFFSET ?`, q, like, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	items := make([]Account, 0, limit)
	for rows.Next() {
		var a Account
		if err := rows.Scan(&a.UID, &a.Email, &a.Role, &a.CreatedAt, &a.LastLoginAt,
			&a.QuotaBytes,
			&a.DocumentBytes, &a.DocumentCount,
			&a.ImageBytes, &a.ImageCount,
			&a.VersionBytes, &a.VersionCount,
			&a.EbookBytes, &a.EbookCount,
		); err != nil {
			return nil, 0, err
		}
		a.UseBytes()
		items = append(items, a)
	}
	return items, total, rows.Err()
}

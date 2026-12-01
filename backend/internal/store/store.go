package store

import (
	"context"
	"errors"
	"time"
)

var (
	ErrNotFound = errors.New("store: document not found")
	// ErrConflict 表示乐观锁失败：记录已被其他请求改动
	ErrConflict = errors.New("store: document modified")
	// ErrChecksumConflict 表示新内容与另一篇文档重复
	ErrChecksumConflict = errors.New("store: checksum conflicts with another document")
)

// Document 是一条 Markdown 文档记录。
type Document struct {
	ID int64
	// Owner 是文档归属账号的 uid；首次登录前创建的存量为空串
	Owner    string
	Title    string
	Filename string
	Content  string
	Size     int
	Checksum string
	// Revision 每次正文变更 +1，用作乐观锁版本号（比秒级的 updated_at 可靠）
	Revision  int
	CreatedAt time.Time
	UpdatedAt time.Time
}

// Store 是数据访问接口，MySQL 实现见 mysql.go。
// 抽成接口是为了单测替换，以及将来换库时不动 service。
type Store interface {
	List(ctx context.Context, owner, q string, offset, limit int) ([]Document, int, error)
	Get(ctx context.Context, owner string, id int64) (*Document, error)
	// Create 写入一条记录；若 checksum 已存在则返回已有记录且 created=false。
	Create(ctx context.Context, doc Document) (result *Document, created bool, err error)
	UpdateTitle(ctx context.Context, owner string, id int64, title string) (*Document, error)
	// UpdateContent 按版本号更新正文：baseRevision 与库里不一致时返回 ErrConflict。
	UpdateContent(ctx context.Context, owner string, id int64, content string, size int, checksum string, title string, baseRevision int) (*Document, error)
	Delete(ctx context.Context, owner string, id int64) error
	// EnsureAccount 登录后登记账号，created 表示这是该实例的第一个账号
	EnsureAccount(ctx context.Context, uid, email string) (created bool, err error)
	// ClaimUnowned 把首次登录前留下的无主文档划给当前账号，返回条数
	ClaimUnowned(ctx context.Context, uid string) (int64, error)
	// SetShareToken 写入共享令牌哈希；空串表示撤销
	SetShareToken(ctx context.Context, owner string, id int64, hash string) error
	// GetShared 按令牌哈希读取任意账号的文档，只用于公开只读分享
	GetShared(ctx context.Context, hash string) (*Document, error)
}

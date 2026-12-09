package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/go-sql-driver/mysql"
)

// Ebook 是书架里的一本书。二进制内容单独按需读取，列表只带元数据。
type Ebook struct {
	ID          int64
	Filename    string
	Title       string
	Author      string
	Language    string
	AIProfile   string
	Size        int
	HasCover    bool
	CFI         string
	Percentage  float64
	Bookmarks   json.RawMessage
	Annotations json.RawMessage
	LastReadAt  *time.Time
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

// EbookInput 是一次导入所需的完整数据；封面可选。
type EbookInput struct {
	Filename    string
	Title       string
	Author      string
	Language    string
	AIProfile   string
	CFI         string
	Percentage  float64
	Bookmarks   json.RawMessage
	Annotations json.RawMessage
	LastReadAt  *time.Time
	Checksum    string
	Book        []byte
	Cover       []byte
	CoverMIME   string
}

// EbookPatch 只更新显式提供的字段；nil 表示保持不变。
type EbookPatch struct {
	Title       *string
	Author      *string
	Language    *string
	AIProfile   *string
	CFI         *string
	Percentage  *float64
	Bookmarks   json.RawMessage
	Annotations json.RawMessage
	LastReadAt  *time.Time
}

// EbookStore 是电子书的数据访问接口。
type EbookStore interface {
	ListEbooks(ctx context.Context, owner string, offset, limit int) ([]Ebook, int, error)
	// AddEbook 按 owner + checksum 去重；已存在时返回已有记录且 created=false。
	AddEbook(ctx context.Context, owner string, in EbookInput) (book Ebook, created bool, err error)
	GetEbook(ctx context.Context, owner string, id int64) (*Ebook, error)
	EbookBytes(ctx context.Context, owner string, id int64) ([]byte, string, error)
	EbookCover(ctx context.Context, owner string, id int64) ([]byte, string, error)
	UpdateEbook(ctx context.Context, owner string, id int64, patch EbookPatch) (*Ebook, error)
	DeleteEbook(ctx context.Context, owner string, id int64) error
}

const ebookColumns = `id, filename, title, author, language, ai_profile, size,
	cover IS NOT NULL, cfi, percentage, COALESCE(bookmarks, 'null'), COALESCE(annotations, 'null'),
	last_read_at, created_at, updated_at`

func scanEbook(row interface{ Scan(...any) error }) (*Ebook, error) {
	var b Ebook
	var lastRead sql.NullTime
	if err := row.Scan(&b.ID, &b.Filename, &b.Title, &b.Author, &b.Language, &b.AIProfile, &b.Size,
		&b.HasCover, &b.CFI, &b.Percentage, &b.Bookmarks, &b.Annotations, &lastRead, &b.CreatedAt, &b.UpdatedAt); err != nil {
		return nil, err
	}
	if lastRead.Valid {
		b.LastReadAt = &lastRead.Time
	}
	return &b, nil
}

func (m *MySQL) ListEbooks(ctx context.Context, owner string, offset, limit int) ([]Ebook, int, error) {
	var total int
	if err := m.db.QueryRowContext(ctx, `SELECT COUNT(1) FROM ebook_library WHERE owner=?`, owner).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := m.db.QueryContext(ctx,
		`SELECT `+ebookColumns+` FROM ebook_library WHERE owner=? ORDER BY id DESC LIMIT ? OFFSET ?`,
		owner, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	items := make([]Ebook, 0, limit)
	for rows.Next() {
		book, err := scanEbook(rows)
		if err != nil {
			return nil, 0, err
		}
		items = append(items, *book)
	}
	return items, total, rows.Err()
}

func (m *MySQL) AddEbook(ctx context.Context, owner string, in EbookInput) (Ebook, bool, error) {
	var cover any
	if len(in.Cover) > 0 {
		cover = in.Cover
	}
	var bookmarks, annotations any
	if len(in.Bookmarks) > 0 {
		bookmarks = []byte(in.Bookmarks)
	}
	if len(in.Annotations) > 0 {
		annotations = []byte(in.Annotations)
	}
	var lastRead any
	if in.LastReadAt != nil {
		lastRead = *in.LastReadAt
	}
	res, err := m.db.ExecContext(ctx,
		`INSERT INTO ebook_library(owner, filename, title, author, language, ai_profile, size, bytes, checksum,
			book, cover, cover_mime, cfi, percentage, bookmarks, annotations, last_read_at)
		 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		owner, in.Filename, in.Title, in.Author, in.Language, in.AIProfile,
		len(in.Book), len(in.Book)+len(in.Cover), in.Checksum,
		in.Book, cover, in.CoverMIME, in.CFI, in.Percentage, bookmarks, annotations, lastRead)
	if err != nil {
		var myErr *mysql.MySQLError
		if errors.As(err, &myErr) && myErr.Number == 1062 {
			existing, getErr := m.getEbookByChecksum(ctx, owner, in.Checksum)
			if getErr != nil {
				return Ebook{}, false, getErr
			}
			return *existing, false, nil
		}
		return Ebook{}, false, err
	}

	id, err := res.LastInsertId()
	if err != nil {
		return Ebook{}, false, err
	}
	created, err := m.GetEbook(ctx, owner, id)
	if err != nil {
		return Ebook{}, false, err
	}
	return *created, true, nil
}

func (m *MySQL) getEbookByChecksum(ctx context.Context, owner, checksum string) (*Ebook, error) {
	row := m.db.QueryRowContext(ctx,
		`SELECT `+ebookColumns+` FROM ebook_library WHERE owner=? AND checksum=?`, owner, checksum)
	book, err := scanEbook(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return book, err
}

func (m *MySQL) GetEbook(ctx context.Context, owner string, id int64) (*Ebook, error) {
	row := m.db.QueryRowContext(ctx,
		`SELECT `+ebookColumns+` FROM ebook_library WHERE id=? AND owner=?`, id, owner)
	book, err := scanEbook(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return book, err
}

func (m *MySQL) EbookBytes(ctx context.Context, owner string, id int64) ([]byte, string, error) {
	var data []byte
	var filename string
	err := m.db.QueryRowContext(ctx,
		`SELECT book, filename FROM ebook_library WHERE id=? AND owner=?`, id, owner).Scan(&data, &filename)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, "", ErrNotFound
	}
	return data, filename, err
}

func (m *MySQL) EbookCover(ctx context.Context, owner string, id int64) ([]byte, string, error) {
	var data []byte
	var mime string
	err := m.db.QueryRowContext(ctx,
		`SELECT cover, cover_mime FROM ebook_library WHERE id=? AND owner=? AND cover IS NOT NULL`, id, owner).Scan(&data, &mime)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, "", ErrNotFound
	}
	if err == nil && mime == "" {
		mime = "image/jpeg"
	}
	return data, mime, err
}

func (m *MySQL) UpdateEbook(ctx context.Context, owner string, id int64, patch EbookPatch) (*Ebook, error) {
	sets := make([]string, 0, 10)
	args := make([]any, 0, 12)
	if patch.Title != nil {
		sets = append(sets, "title=?")
		args = append(args, *patch.Title)
	}
	if patch.Author != nil {
		sets = append(sets, "author=?")
		args = append(args, *patch.Author)
	}
	if patch.Language != nil {
		sets = append(sets, "language=?")
		args = append(args, *patch.Language)
	}
	if patch.AIProfile != nil {
		sets = append(sets, "ai_profile=?")
		args = append(args, *patch.AIProfile)
	}
	if patch.CFI != nil {
		sets = append(sets, "cfi=?")
		args = append(args, *patch.CFI)
	}
	if patch.Percentage != nil {
		sets = append(sets, "percentage=?")
		args = append(args, *patch.Percentage)
	}
	if patch.Bookmarks != nil {
		sets = append(sets, "bookmarks=?")
		args = append(args, []byte(patch.Bookmarks))
	}
	if patch.Annotations != nil {
		sets = append(sets, "annotations=?")
		args = append(args, []byte(patch.Annotations))
	}
	if patch.LastReadAt != nil {
		sets = append(sets, "last_read_at=?")
		args = append(args, *patch.LastReadAt)
	}
	if len(sets) == 0 {
		return m.GetEbook(ctx, owner, id)
	}
	sets = append(sets, "updated_at=CURRENT_TIMESTAMP")
	args = append(args, id, owner)

	res, err := m.db.ExecContext(ctx,
		`UPDATE ebook_library SET `+strings.Join(sets, ", ")+` WHERE id=? AND owner=?`, args...)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		// 值未变化时 RowsAffected 也可能为 0，需要再确认存在性
		return m.GetEbook(ctx, owner, id)
	}
	return m.GetEbook(ctx, owner, id)
}

func (m *MySQL) DeleteEbook(ctx context.Context, owner string, id int64) error {
	res, err := m.db.ExecContext(ctx, `DELETE FROM ebook_library WHERE id=? AND owner=?`, id, owner)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

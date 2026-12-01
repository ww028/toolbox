package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"sort"
	"strings"

	"github.com/go-sql-driver/mysql"

	"github.com/ww028/toolbox/backend/migrations"
)

const defaultDSN = "root:@tcp(127.0.0.1:3306)/toolbox?charset=utf8mb4&parseTime=true&loc=Local"

func DefaultDSN() string { return defaultDSN }

// EnsureDatabase 在库不存在时创建，避免第一次启动还要手工建库。
func EnsureDatabase(dsn string) error {
	cfg, err := mysql.ParseDSN(dsn)
	if err != nil {
		return fmt.Errorf("解析 DSN: %w", err)
	}
	if cfg.DBName == "" {
		return nil
	}

	serverCfg := *cfg
	serverCfg.DBName = ""
	db, err := sql.Open("mysql", serverCfg.FormatDSN())
	if err != nil {
		return err
	}
	defer db.Close()

	stmt := fmt.Sprintf("CREATE DATABASE IF NOT EXISTS `%s` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci",
		strings.ReplaceAll(cfg.DBName, "`", "``"))
	if _, err := db.Exec(stmt); err != nil {
		return fmt.Errorf("建库: %w", err)
	}
	return nil
}

type MySQL struct {
	db *sql.DB
}

func Open(dsn string) (*MySQL, error) {
	db, err := sql.Open("mysql", dsn)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(10)
	db.SetMaxIdleConns(5)
	if err := db.Ping(); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("连接 MySQL: %w", err)
	}
	return &MySQL{db: db}, nil
}

func (m *MySQL) Close() error { return m.db.Close() }

// Migrate 幂等执行 embed 的 SQL 脚本，用 schema_migrations 记录版本。
func (m *MySQL) Migrate(ctx context.Context) error {
	if _, err := m.db.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations (
		version VARCHAR(64) PRIMARY KEY,
		applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
	)`); err != nil {
		return fmt.Errorf("创建迁移表: %w", err)
	}

	entries, err := fs.ReadDir(migrations.FS, ".")
	if err != nil {
		return err
	}
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".sql") {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)

	for _, name := range names {
		var exists int
		err := m.db.QueryRowContext(ctx, `SELECT COUNT(1) FROM schema_migrations WHERE version = ?`, name).Scan(&exists)
		if err != nil {
			return err
		}
		if exists > 0 {
			continue
		}

		body, err := migrations.FS.ReadFile(name)
		if err != nil {
			return err
		}
		for _, stmt := range splitStatements(string(body)) {
			if _, err := m.db.ExecContext(ctx, stmt); err != nil {
				return fmt.Errorf("执行 %s: %w", name, err)
			}
		}
		if _, err := m.db.ExecContext(ctx, `INSERT INTO schema_migrations(version) VALUES (?)`, name); err != nil {
			return err
		}
	}
	return nil
}

func splitStatements(sqlText string) []string {
	parts := strings.Split(sqlText, ";")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if s := strings.TrimSpace(p); s != "" {
			out = append(out, s)
		}
	}
	return out
}

func (m *MySQL) List(ctx context.Context, q string, offset, limit int) ([]Document, int, error) {
	where := ""
	args := []any{}
	if q != "" {
		where = " WHERE title LIKE ? OR filename LIKE ?"
		like := "%" + q + "%"
		args = append(args, like, like)
	}

	var total int
	if err := m.db.QueryRowContext(ctx, "SELECT COUNT(1) FROM document"+where, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	query := "SELECT id, title, filename, size, checksum, revision, created_at, updated_at FROM document" +
		where + " ORDER BY updated_at DESC, id DESC LIMIT ? OFFSET ?"
	rows, err := m.db.QueryContext(ctx, query, append(args, limit, offset)...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	items := make([]Document, 0, limit)
	for rows.Next() {
		var d Document
		if err := rows.Scan(&d.ID, &d.Title, &d.Filename, &d.Size, &d.Checksum, &d.Revision, &d.CreatedAt, &d.UpdatedAt); err != nil {
			return nil, 0, err
		}
		items = append(items, d)
	}
	return items, total, rows.Err()
}

func (m *MySQL) Get(ctx context.Context, id int64) (*Document, error) {
	var d Document
	err := m.db.QueryRowContext(ctx,
		"SELECT id, title, filename, content, size, checksum, revision, created_at, updated_at FROM document WHERE id = ?", id,
	).Scan(&d.ID, &d.Title, &d.Filename, &d.Content, &d.Size, &d.Checksum, &d.Revision, &d.CreatedAt, &d.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &d, nil
}

func (m *MySQL) Create(ctx context.Context, doc Document) (*Document, bool, error) {
	res, err := m.db.ExecContext(ctx,
		`INSERT INTO document(title, filename, content, size, checksum) VALUES(?, ?, ?, ?, ?)`,
		doc.Title, doc.Filename, doc.Content, doc.Size, doc.Checksum)
	if err != nil {
		var myErr *mysql.MySQLError
		if errors.As(err, &myErr) && myErr.Number == 1062 {
			existing, getErr := m.getByChecksum(ctx, doc.Checksum)
			if getErr != nil {
				return nil, false, getErr
			}
			return existing, false, nil
		}
		return nil, false, err
	}

	id, err := res.LastInsertId()
	if err != nil {
		return nil, false, err
	}
	created, err := m.Get(ctx, id)
	if err != nil {
		return nil, false, err
	}
	return created, true, nil
}

func (m *MySQL) getByChecksum(ctx context.Context, checksum string) (*Document, error) {
	var d Document
	err := m.db.QueryRowContext(ctx,
		"SELECT id, title, filename, size, checksum, revision, created_at, updated_at FROM document WHERE checksum = ?", checksum,
	).Scan(&d.ID, &d.Title, &d.Filename, &d.Size, &d.Checksum, &d.Revision, &d.CreatedAt, &d.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return &d, nil
}

func (m *MySQL) UpdateTitle(ctx context.Context, id int64, title string) (*Document, error) {
	res, err := m.db.ExecContext(ctx, "UPDATE document SET title = ? WHERE id = ?", title, id)
	if err != nil {
		return nil, err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		// 值未变化时 RowsAffected 可能为 0，需要再确认存在性
		if _, err := m.Get(ctx, id); err != nil {
			return nil, err
		}
	}
	return m.Get(ctx, id)
}

func (m *MySQL) UpdateContent(ctx context.Context, id int64, content string, size int, checksum string, baseRevision int) (*Document, error) {
	res, err := m.db.ExecContext(ctx,
		"UPDATE document SET content = ?, size = ?, checksum = ?, revision = revision + 1 WHERE id = ? AND revision = ?",
		content, size, checksum, id, baseRevision)
	if err != nil {
		var myErr *mysql.MySQLError
		if errors.As(err, &myErr) && myErr.Number == 1062 {
			return nil, ErrChecksumConflict
		}
		return nil, err
	}

	if n, _ := res.RowsAffected(); n == 0 {
		// 没更新到：要么文档不在，要么版本已变
		if _, err := m.Get(ctx, id); errors.Is(err, ErrNotFound) {
			return nil, ErrNotFound
		}
		return nil, ErrConflict
	}
	return m.Get(ctx, id)
}

func (m *MySQL) Delete(ctx context.Context, id int64) error {
	res, err := m.db.ExecContext(ctx, "DELETE FROM document WHERE id = ?", id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

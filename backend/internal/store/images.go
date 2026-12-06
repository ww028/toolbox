package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

type Image struct {
	ID       int64           `json:"id"`
	Filename string          `json:"filename"`
	Size     int             `json:"size"`
	Revision int             `json:"revision"`
	Settings json.RawMessage `json:"settings"`
	HasThumb bool            `json:"hasThumb"`
}

// imageVersionLimit 是单张原图保留的生成版本上限，超出后删除最旧的记录。
// 单账号配额 200MB 下，50 个版本能让一张图就吃满配额，因此收紧到 10。
const imageVersionLimit = 10

// ImageVersion 是一次「生成结果」的成品快照，归属某张原图。
type ImageVersion struct {
	ID        int64     `json:"id"`
	Filename  string    `json:"filename"`
	Format    string    `json:"format"`
	Width     int       `json:"width"`
	Height    int       `json:"height"`
	Size      int       `json:"size"`
	CreatedAt time.Time `json:"createdAt"`
}

type ImageStore interface {
	ListImages(context.Context, string, int, int) ([]Image, int, error)
	AddImage(context.Context, string, string, string, []byte, []byte) (Image, error)
	ImageBytes(context.Context, string, int64) ([]byte, string, error)
	ImageThumb(context.Context, string, int64) ([]byte, string, error)
	SaveImageSettings(context.Context, string, int64, int, json.RawMessage) error
	DeleteImage(context.Context, string, int64) error
	ListImageVersions(context.Context, string, int64) ([]ImageVersion, error)
	AddImageVersion(context.Context, string, int64, string, string, string, int, int, []byte) (ImageVersion, error)
	ImageVersionContent(context.Context, string, int64, int64) ([]byte, string, string, error)
	DeleteImageVersion(context.Context, string, int64, int64) error
}

func (m *MySQL) ListImages(ctx context.Context, owner string, offset, limit int) ([]Image, int, error) {
	var total int
	if err := m.db.QueryRowContext(ctx, `SELECT COUNT(1) FROM image_library WHERE owner=?`, owner).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := m.db.QueryContext(ctx,
		`SELECT id, filename, OCTET_LENGTH(original), revision, COALESCE(settings,'null'), thumb IS NOT NULL
		 FROM image_library WHERE owner=? ORDER BY id DESC LIMIT ? OFFSET ?`, owner, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	items := []Image{}
	for rows.Next() {
		var i Image
		var settings []byte
		if err := rows.Scan(&i.ID, &i.Filename, &i.Size, &i.Revision, &settings, &i.HasThumb); err != nil {
			return nil, 0, err
		}
		i.Settings = settings
		items = append(items, i)
	}
	return items, total, rows.Err()
}
func (m *MySQL) AddImage(ctx context.Context, owner, name, mime string, b, thumb []byte) (Image, error) {
	var t any
	if len(thumb) > 0 {
		t = thumb
	}
	res, err := m.db.ExecContext(ctx,
		`INSERT INTO image_library(owner,filename,mime,bytes,original,thumb) VALUES(?,?,?,?,?,?)`,
		owner, name, mime, len(b)+len(thumb), b, t)
	if err != nil {
		return Image{}, err
	}
	id, err := res.LastInsertId()
	return Image{ID: id, Filename: name, Size: len(b), Revision: 1, HasThumb: len(thumb) > 0}, err
}
func (m *MySQL) ImageBytes(ctx context.Context, owner string, id int64) ([]byte, string, error) {
	var b []byte
	var mime string
	err := m.db.QueryRowContext(ctx, `SELECT original,mime FROM image_library WHERE owner=? AND id=?`, owner, id).Scan(&b, &mime)
	if errors.Is(err, sql.ErrNoRows) {
		err = ErrNotFound
	}
	return b, mime, err
}

// ImageThumb 返回缩略图；旧记录没有缩略图时回退到原图。
func (m *MySQL) ImageThumb(ctx context.Context, owner string, id int64) ([]byte, string, error) {
	var thumb, original []byte
	var mime string
	err := m.db.QueryRowContext(ctx, `SELECT thumb,mime,original FROM image_library WHERE owner=? AND id=?`, owner, id).Scan(&thumb, &mime, &original)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, "", ErrNotFound
	}
	if err != nil {
		return nil, "", err
	}
	if len(thumb) > 0 {
		return thumb, "image/jpeg", nil
	}
	return original, mime, nil
}

func (m *MySQL) DeleteImage(ctx context.Context, owner string, id int64) error {
	tx, err := m.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(ctx, `DELETE FROM image_library WHERE id=? AND owner=?`, id, owner)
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
	if _, err := tx.ExecContext(ctx, `DELETE FROM image_version WHERE image_id=?`, id); err != nil {
		return err
	}
	return tx.Commit()
}
func (m *MySQL) SaveImageSettings(ctx context.Context, owner string, id int64, revision int, settings json.RawMessage) error {
	res, err := m.db.ExecContext(ctx, `UPDATE image_library SET settings=?,revision=revision+1 WHERE owner=? AND id=? AND revision=?`, string(settings), owner, id, revision)
	if err != nil {
		return err
	}
	n, err := res.RowsAffected()
	if err == nil && n == 0 {
		return ErrConflict
	}
	return err
}

func (m *MySQL) ListImageVersions(ctx context.Context, owner string, imageID int64) ([]ImageVersion, error) {
	rows, err := m.db.QueryContext(ctx,
		`SELECT v.id, v.filename, v.format, v.width, v.height, OCTET_LENGTH(v.content), v.created_at
		 FROM image_version v JOIN image_library i ON i.id = v.image_id
		 WHERE v.image_id = ? AND i.owner = ? ORDER BY v.id DESC`, imageID, owner)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := []ImageVersion{}
	for rows.Next() {
		var v ImageVersion
		if err := rows.Scan(&v.ID, &v.Filename, &v.Format, &v.Width, &v.Height, &v.Size, &v.CreatedAt); err != nil {
			return nil, err
		}
		items = append(items, v)
	}
	return items, rows.Err()
}

// AddImageVersion 用 INSERT ... SELECT 同时完成归属校验：原图不属于该账号时不会写入。
func (m *MySQL) AddImageVersion(ctx context.Context, owner string, imageID int64, filename, mime, format string, width, height int, content []byte) (ImageVersion, error) {
	res, err := m.db.ExecContext(ctx,
		`INSERT INTO image_version(image_id, filename, mime, format, width, height, bytes, content)
		 SELECT id, ?, ?, ?, ?, ?, ?, ? FROM image_library WHERE id = ? AND owner = ?`,
		filename, mime, format, width, height, len(content), content, imageID, owner)
	if err != nil {
		return ImageVersion{}, err
	}
	n, err := res.RowsAffected()
	if err != nil {
		return ImageVersion{}, err
	}
	if n == 0 {
		return ImageVersion{}, ErrNotFound
	}
	id, err := res.LastInsertId()
	if err != nil {
		return ImageVersion{}, err
	}
	m.trimImageVersions(ctx, imageID)
	return ImageVersion{ID: id, Filename: filename, Format: format, Width: width, Height: height, Size: len(content), CreatedAt: time.Now()}, nil
}

// trimImageVersions 只保留单张原图最近的版本，避免存储无限增长。
func (m *MySQL) trimImageVersions(ctx context.Context, imageID int64) {
	_, _ = m.db.ExecContext(ctx,
		`DELETE FROM image_version WHERE image_id = ? AND id NOT IN (
			SELECT id FROM (SELECT id FROM image_version WHERE image_id = ? ORDER BY id DESC LIMIT ?) keep
		)`, imageID, imageID, imageVersionLimit)
}

func (m *MySQL) DeleteImageVersion(ctx context.Context, owner string, imageID, versionID int64) error {
	res, err := m.db.ExecContext(ctx,
		`DELETE v FROM image_version v JOIN image_library i ON i.id = v.image_id
		 WHERE v.id = ? AND v.image_id = ? AND i.owner = ?`, versionID, imageID, owner)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

func (m *MySQL) ImageVersionContent(ctx context.Context, owner string, imageID, versionID int64) ([]byte, string, string, error) {
	var b []byte
	var mime, filename string
	err := m.db.QueryRowContext(ctx,
		`SELECT v.content, v.mime, v.filename FROM image_version v JOIN image_library i ON i.id = v.image_id
		 WHERE v.image_id = ? AND v.id = ? AND i.owner = ?`, imageID, versionID, owner).Scan(&b, &mime, &filename)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, "", "", ErrNotFound
	}
	return b, mime, filename, err
}

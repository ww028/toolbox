package service

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/ww028/toolbox/backend/internal/store"
)

// Error 是可直接映射为 HTTP 响应的业务错误。
type Error struct {
	Code    string
	Message string
}

func (e *Error) Error() string { return e.Code + ": " + e.Message }

func newError(code, message string) *Error { return &Error{Code: code, Message: message} }

var (
	ErrNotFound         = newError("not_found", "文件不存在")
	ErrUnsupportedType  = newError("unsupported_type", "只支持 .md / .markdown / .mdown / .txt 文件")
	ErrInvalidTitle     = newError("invalid_title", "标题长度需在 1–200 个字符之间")
	ErrConflict         = newError("conflict", "文档已被更新，请刷新后重试")
	ErrChecksumConflict = newError("checksum_conflict", "修改后的内容与另一篇文档重复")
)

var allowedExt = map[string]bool{
	".md": true, ".markdown": true, ".mdown": true, ".txt": true,
}

type Service struct {
	store    store.Store
	maxBytes int64
}

func New(st store.Store, maxBytes int64) *Service {
	return &Service{store: st, maxBytes: maxBytes}
}

type Page struct {
	Items    []store.Document
	Total    int
	Page     int
	PageSize int
}

func (s *Service) List(ctx context.Context, owner, q string, page, pageSize int) (*Page, error) {
	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}

	items, total, err := s.store.List(ctx, owner, strings.TrimSpace(q), (page-1)*pageSize, pageSize)
	if err != nil {
		return nil, err
	}
	return &Page{Items: items, Total: total, Page: page, PageSize: pageSize}, nil
}

func (s *Service) Get(ctx context.Context, owner string, id int64) (*store.Document, error) {
	doc, err := s.store.Get(ctx, owner, id)
	if errors.Is(err, store.ErrNotFound) {
		return nil, ErrNotFound
	}
	return doc, err
}

// Upload 校验并入库；同内容重复上传返回已有记录，created=false。
func (s *Service) Upload(ctx context.Context, owner, filename string, data []byte) (*store.Document, bool, error) {
	ext := strings.ToLower(filepath.Ext(filename))
	if !allowedExt[ext] {
		return nil, false, ErrUnsupportedType
	}
	if int64(len(data)) > s.maxBytes {
		return nil, false, newError("file_too_large", "单个文件不能超过 "+humanMB(s.maxBytes))
	}
	if len(data) == 0 {
		return nil, false, newError("invalid_argument", "文件内容为空")
	}

	content := strings.TrimPrefix(string(data), "\uFEFF") // 去掉 BOM
	if !utf8.ValidString(content) {
		return nil, false, newError("invalid_encoding", "文件不是有效的 UTF-8 文本")
	}

	sum := sha256.Sum256([]byte(content))
	doc := store.Document{
		Owner:    owner,
		Title:    extractTitle(content, filename),
		Filename: sanitizeFilename(filename),
		Content:  content,
		Size:     len(content),
		Checksum: hex.EncodeToString(sum[:]),
	}
	return s.store.Create(ctx, doc)
}

func (s *Service) UpdateTitle(ctx context.Context, owner string, id int64, title string) (*store.Document, error) {
	title = strings.TrimSpace(title)
	if utf8.RuneCountInString(title) < 1 || utf8.RuneCountInString(title) > 200 {
		return nil, ErrInvalidTitle
	}
	doc, err := s.store.UpdateTitle(ctx, owner, id, title)
	if errors.Is(err, store.ErrNotFound) {
		return nil, ErrNotFound
	}
	return doc, err
}

// UpdateContent 保存正文（目前主要用于勾选任务状态），带版本号乐观锁。
func (s *Service) UpdateContent(ctx context.Context, owner string, id int64, content string, baseRevision int) (*store.Document, error) {
	if int64(len(content)) > s.maxBytes {
		return nil, newError("file_too_large", "内容超过 "+humanMB(s.maxBytes))
	}
	if content == "" {
		return nil, newError("invalid_argument", "内容不能为空")
	}
	if !utf8.ValidString(content) {
		return nil, newError("invalid_encoding", "内容不是有效的 UTF-8 文本")
	}

	sum := sha256.Sum256([]byte(content))
	// 标题跟着正文的首个 H1 走；没有 H1 时传空，由 store 保留原标题
	doc, err := s.store.UpdateContent(ctx, owner, id, content, len(content), hex.EncodeToString(sum[:]), extractH1(content), baseRevision)
	if errors.Is(err, store.ErrNotFound) {
		return nil, ErrNotFound
	}
	if errors.Is(err, store.ErrConflict) {
		return nil, ErrConflict
	}
	if errors.Is(err, store.ErrChecksumConflict) {
		return nil, ErrChecksumConflict
	}
	return doc, err
}

func (s *Service) Delete(ctx context.Context, owner string, id int64) error {
	err := s.store.Delete(ctx, owner, id)
	if errors.Is(err, store.ErrNotFound) {
		return ErrNotFound
	}
	return err
}

// EnsureAccount 登记账号；实例里第一个账号会接手登录前留下的无主文档。
func (s *Service) EnsureAccount(ctx context.Context, uid, email string) (bool, int64, error) {
	created, err := s.store.EnsureAccount(ctx, uid, email)
	if err != nil {
		return false, 0, err
	}
	if !created {
		return false, 0, nil
	}
	claimed, err := s.store.ClaimUnowned(ctx, uid)
	if err != nil {
		return true, 0, err
	}
	return true, claimed, nil
}

var shareTokenPattern = regexp.MustCompile(`^[0-9a-f]{32}$`)

// CreateShare 生成只读共享令牌；库里只存 SHA-256，链接本身是唯一凭证。
func (s *Service) CreateShare(ctx context.Context, owner string, id int64) (string, error) {
	buf := make([]byte, 16)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	token := hex.EncodeToString(buf)
	hash := sha256.Sum256([]byte(token))
	if err := s.store.SetShareToken(ctx, owner, id, hex.EncodeToString(hash[:])); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return "", ErrNotFound
		}
		return "", err
	}
	return token, nil
}

// RevokeShare 撤销共享链接，旧地址立即失效。
func (s *Service) RevokeShare(ctx context.Context, owner string, id int64) error {
	err := s.store.SetShareToken(ctx, owner, id, "")
	if errors.Is(err, store.ErrNotFound) {
		return ErrNotFound
	}
	return err
}

// GetShared 用令牌换文档，不校验归属。
func (s *Service) GetShared(ctx context.Context, token string) (*store.Document, error) {
	if !shareTokenPattern.MatchString(token) {
		return nil, ErrNotFound
	}
	hash := sha256.Sum256([]byte(token))
	doc, err := s.store.GetShared(ctx, hex.EncodeToString(hash[:]))
	if errors.Is(err, store.ErrNotFound) {
		return nil, ErrNotFound
	}
	return doc, err
}

// extractH1 只取正文中第一个一级标题；跳过代码围栏内的伪标题，没有则返回空串。
func extractH1(content string) string {
	inFence := false
	for _, line := range strings.Split(content, "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "```") || strings.HasPrefix(trimmed, "~~~") {
			inFence = !inFence
			continue
		}
		if inFence {
			continue
		}
		if strings.HasPrefix(trimmed, "# ") {
			title := strings.TrimSpace(strings.Trim(trimmed[2:], "#"))
			if title != "" {
				return truncateRunes(title, 200)
			}
		}
	}
	return ""
}

// extractTitle 取正文首个 H1，没有则回退到文件名。
func extractTitle(content, filename string) string {
	if title := extractH1(content); title != "" {
		return title
	}
	base := filepath.Base(filename)
	title := strings.TrimSpace(strings.TrimSuffix(base, filepath.Ext(base)))
	if title == "" {
		return "未命名文档"
	}
	return truncateRunes(title, 200)
}

func sanitizeFilename(name string) string {
	name = filepath.Base(strings.ReplaceAll(name, "\\", "/"))
	if name == "." || name == "/" || name == "" {
		return "未命名.md"
	}
	return truncateRunes(name, 200)
}

func truncateRunes(s string, max int) string {
	runes := []rune(s)
	if len(runes) <= max {
		return s
	}
	return string(runes[:max])
}

func humanMB(bytes int64) string {
	return strconv.FormatInt(max(1, bytes/(1024*1024)), 10) + "MB"
}

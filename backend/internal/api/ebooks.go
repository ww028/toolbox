package api

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/ww028/toolbox/backend/internal/store"
)

const (
	ebookCoverMaxBytes = 2 << 20
	ebookTitleMaxRunes = 512
	ebookNameMaxRunes  = 255
)

type ebookMetadata struct {
	Title       string          `json:"title"`
	Author      string          `json:"author"`
	Language    string          `json:"language"`
	AIProfile   string          `json:"aiProfile"`
	CFI         string          `json:"cfi"`
	Percentage  float64         `json:"percentage"`
	Bookmarks   json.RawMessage `json:"bookmarks"`
	Annotations json.RawMessage `json:"annotations"`
	LastReadAt  *int64          `json:"lastReadAt"`
}

type ebookPatch struct {
	Title       *string         `json:"title"`
	Author      *string         `json:"author"`
	Language    *string         `json:"language"`
	AIProfile   *string         `json:"aiProfile"`
	CFI         *string         `json:"cfi"`
	Percentage  *float64        `json:"percentage"`
	Bookmarks   json.RawMessage `json:"bookmarks"`
	Annotations json.RawMessage `json:"annotations"`
	LastReadAt  *int64          `json:"lastReadAt"`
}

func (s *Server) listEbooks(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	q := r.URL.Query()
	page := parseInt(q.Get("page"), 1)
	pageSize := parseInt(q.Get("pageSize"), 100)
	if pageSize > 200 {
		pageSize = 200
	}
	items, total, err := s.ebooks.ListEbooks(r.Context(), ownerOf(r), (page-1)*pageSize, pageSize)
	if err != nil {
		writeServerError(w, err)
		return
	}
	out := make([]map[string]any, 0, len(items))
	for _, item := range items {
		out = append(out, ebookJSON(item))
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": out, "total": total, "page": page, "pageSize": pageSize})
}

func (s *Server) addEbook(w http.ResponseWriter, r *http.Request) {
	if !s.diskGuard(w) {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, s.maxEbook+ebookCoverMaxBytes+(1<<20))
	if err := r.ParseMultipartForm(8 << 20); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			writeError(w, http.StatusRequestEntityTooLarge, "file_too_large",
				fmt.Sprintf("上传内容超过限制：EPUB 最大 %d MB，封面最大 2 MB", s.maxEbook>>20))
			return
		}
		writeError(w, http.StatusBadRequest, "invalid_argument", "上传请求格式不正确，请重新选择 EPUB 后重试")
		return
	}
	defer func() { _ = r.MultipartForm.RemoveAll() }()

	file, header, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_argument", "没有收到 EPUB 文件，请重新选择文件后重试")
		return
	}
	defer func() { _ = file.Close() }()

	data, err := io.ReadAll(io.LimitReader(file, s.maxEbook+1))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_argument", "读取 EPUB 失败，请重新选择文件后重试")
		return
	}
	if int64(len(data)) > s.maxEbook {
		writeError(w, http.StatusRequestEntityTooLarge, "file_too_large",
			fmt.Sprintf("EPUB 不能超过 %d MB，请压缩或拆分后再导入", s.maxEbook>>20))
		return
	}
	if !strings.EqualFold(filepath.Ext(header.Filename), ".epub") {
		writeError(w, http.StatusUnsupportedMediaType, "unsupported_type", "仅支持 .epub 文件，请确认文件扩展名")
		return
	}
	if !isZip(data) {
		writeError(w, http.StatusUnsupportedMediaType, "unsupported_type", "文件不是有效的 EPUB（ZIP 结构校验失败），请重新导出后再试")
		return
	}

	var meta ebookMetadata
	if raw := strings.TrimSpace(r.FormValue("metadata")); raw != "" {
		if err := json.Unmarshal([]byte(raw), &meta); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_argument", "上传元数据格式不正确")
			return
		}
	}
	if err := validateEbookMeta(&meta, header.Filename); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_argument", err.Error())
		return
	}

	var cover []byte
	var coverMIME string
	if cf, _, cfErr := r.FormFile("cover"); cfErr == nil {
		defer func() { _ = cf.Close() }()
		if cover, err = io.ReadAll(io.LimitReader(cf, ebookCoverMaxBytes+1)); err != nil {
			writeError(w, http.StatusBadRequest, "invalid_argument", "读取封面失败")
			return
		}
		if len(cover) > ebookCoverMaxBytes {
			writeError(w, http.StatusRequestEntityTooLarge, "file_too_large", "封面不能超过 2MB")
			return
		}
		coverMIME = http.DetectContentType(cover)
		switch coverMIME {
		case "image/jpeg", "image/png", "image/webp":
		default:
			writeError(w, http.StatusUnsupportedMediaType, "unsupported_type", "封面仅支持 JPEG、PNG、WebP")
			return
		}
	}

	if err := s.checkQuota(r.Context(), ownerOf(r), int64(len(data)+len(cover))); err != nil {
		if !writeQuotaError(w, err) {
			writeServerError(w, err)
		}
		return
	}

	sum := sha256.Sum256(data)
	var lastRead *time.Time
	if meta.LastReadAt != nil && *meta.LastReadAt > 0 {
		t := time.UnixMilli(*meta.LastReadAt)
		lastRead = &t
	}
	book, created, err := s.ebooks.AddEbook(r.Context(), ownerOf(r), store.EbookInput{
		Filename:    header.Filename,
		Title:       meta.Title,
		Author:      meta.Author,
		Language:    meta.Language,
		AIProfile:   meta.AIProfile,
		CFI:         meta.CFI,
		Percentage:  clampPercentage(meta.Percentage),
		Bookmarks:   meta.Bookmarks,
		Annotations: meta.Annotations,
		LastReadAt:  lastRead,
		Checksum:    hex.EncodeToString(sum[:]),
		Book:        data,
		Cover:       cover,
		CoverMIME:   coverMIME,
	})
	if err != nil {
		writeServerError(w, err)
		return
	}
	status := http.StatusCreated
	if !created {
		status = http.StatusOK
	}
	writeJSON(w, status, map[string]any{"item": ebookJSON(book), "created": created})
}

func (s *Server) ebookRaw(w http.ResponseWriter, r *http.Request) {
	id, ok := parseEbookID(w, r)
	if !ok {
		return
	}
	data, filename, err := s.ebooks.EbookBytes(r.Context(), ownerOf(r), id)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "not_found", "电子书不存在，可能已被删除")
			return
		}
		writeServerError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/epub+zip")
	w.Header().Set("Content-Disposition", contentDisposition(filename))
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	// 同一 id 的 EPUB 内容不会变，允许浏览器长期缓存，避免每次打开都重新下载
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	_, _ = w.Write(data)
}

func (s *Server) ebookCover(w http.ResponseWriter, r *http.Request) {
	id, ok := parseEbookID(w, r)
	if !ok {
		return
	}
	data, mime, err := s.ebooks.EbookCover(r.Context(), ownerOf(r), id)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "not_found", "封面不存在或电子书已被删除")
			return
		}
		writeServerError(w, err)
		return
	}
	w.Header().Set("Content-Type", mime)
	w.Header().Set("Cache-Control", "private, max-age=86400")
	_, _ = w.Write(data)
}

func (s *Server) updateEbook(w http.ResponseWriter, r *http.Request) {
	id, ok := parseEbookID(w, r)
	if !ok {
		return
	}
	var body ebookPatch
	if err := json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid_argument", "请求体不是合法 JSON")
		return
	}
	if body.Title != nil {
		title := strings.TrimSpace(*body.Title)
		if title == "" || utf8.RuneCountInString(title) > ebookTitleMaxRunes {
			writeError(w, http.StatusBadRequest, "invalid_argument", "书名不能为空且不能超过 512 字")
			return
		}
		body.Title = &title
	}
	if body.Author != nil {
		author := strings.TrimSpace(*body.Author)
		if utf8.RuneCountInString(author) > ebookNameMaxRunes {
			writeError(w, http.StatusBadRequest, "invalid_argument", "作者名不能超过 255 字")
			return
		}
		body.Author = &author
	}
	if body.Language != nil {
		language := strings.TrimSpace(*body.Language)
		if utf8.RuneCountInString(language) > 32 {
			writeError(w, http.StatusBadRequest, "invalid_argument", "语言标记不能超过 32 字")
			return
		}
		body.Language = &language
	}
	if body.AIProfile != nil && !validAIProfile(*body.AIProfile) {
		writeError(w, http.StatusBadRequest, "invalid_argument", "AI 阅读模式不合法，只能是 wenyan 或 translate")
		return
	}
	if body.CFI != nil && utf8.RuneCountInString(*body.CFI) > 512 {
		writeError(w, http.StatusBadRequest, "invalid_argument", "阅读位置记录不能超过 512 字符")
		return
	}
	if body.Percentage != nil {
		pct := clampPercentage(*body.Percentage)
		body.Percentage = &pct
	}
	var lastRead *time.Time
	if body.LastReadAt != nil {
		if *body.LastReadAt > 0 {
			t := time.UnixMilli(*body.LastReadAt)
			lastRead = &t
		}
	}

	book, err := s.ebooks.UpdateEbook(r.Context(), ownerOf(r), id, store.EbookPatch{
		Title:       body.Title,
		Author:      body.Author,
		Language:    body.Language,
		AIProfile:   body.AIProfile,
		CFI:         body.CFI,
		Percentage:  body.Percentage,
		Bookmarks:   body.Bookmarks,
		Annotations: body.Annotations,
		LastReadAt:  lastRead,
	})
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "not_found", "电子书不存在，可能已被删除")
			return
		}
		writeServerError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, ebookJSON(*book))
}

func (s *Server) deleteEbook(w http.ResponseWriter, r *http.Request) {
	id, ok := parseEbookID(w, r)
	if !ok {
		return
	}
	if err := s.ebooks.DeleteEbook(r.Context(), ownerOf(r), id); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "not_found", "电子书不存在，可能已被删除")
			return
		}
		writeServerError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func ebookJSON(b store.Ebook) map[string]any {
	out := map[string]any{
		"id":         b.ID,
		"filename":   b.Filename,
		"title":      b.Title,
		"author":     b.Author,
		"language":   b.Language,
		"aiProfile":  b.AIProfile,
		"size":       b.Size,
		"hasCover":   b.HasCover,
		"cfi":        b.CFI,
		"percentage": b.Percentage,
		"addedAt":    b.CreatedAt.UnixMilli(),
		"updatedAt":  b.UpdatedAt.UnixMilli(),
	}
	if b.LastReadAt != nil {
		out["lastReadAt"] = b.LastReadAt.UnixMilli()
	}
	if len(b.Bookmarks) > 0 && string(b.Bookmarks) != "null" {
		out["bookmarks"] = b.Bookmarks
	}
	if len(b.Annotations) > 0 && string(b.Annotations) != "null" {
		out["annotations"] = b.Annotations
	}
	return out
}

func validateEbookMeta(meta *ebookMetadata, filename string) error {
	meta.Title = strings.TrimSpace(meta.Title)
	if meta.Title == "" {
		meta.Title = strings.TrimSuffix(filename, filepath.Ext(filename))
	}
	if utf8.RuneCountInString(meta.Title) > ebookTitleMaxRunes {
		return errors.New("书名不能超过 512 字")
	}
	meta.Author = strings.TrimSpace(meta.Author)
	if utf8.RuneCountInString(meta.Author) > ebookNameMaxRunes {
		return errors.New("作者名不能超过 255 字")
	}
	meta.Language = strings.TrimSpace(meta.Language)
	if utf8.RuneCountInString(meta.Language) > 32 {
		return errors.New("语言标记不能超过 32 字")
	}
	if !validAIProfile(meta.AIProfile) {
		return errors.New("AI 阅读模式不合法，只能是 wenyan 或 translate")
	}
	if utf8.RuneCountInString(meta.CFI) > 512 {
		return errors.New("阅读位置记录不能超过 512 字符")
	}
	return nil
}

func validAIProfile(profile string) bool {
	switch profile {
	case "", AIProfileWenyan, AIProfileTranslate:
		return true
	default:
		return false
	}
}

func clampPercentage(pct float64) float64 {
	if pct < 0 {
		return 0
	}
	if pct > 1 {
		return 1
	}
	return pct
}

func parseEbookID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(strings.TrimSpace(r.PathValue("id")), 10, 64)
	if err != nil || id <= 0 {
		writeError(w, http.StatusBadRequest, "invalid_argument", "电子书 ID 不合法")
		return 0, false
	}
	return id, true
}

// isZip 只认 ZIP 魔数：EPUB 本质是 ZIP，先挡掉明显不是电子书的文件。
func isZip(data []byte) bool {
	if len(data) < 4 {
		return false
	}
	return data[0] == 'P' && data[1] == 'K' &&
		((data[2] == 3 && data[3] == 4) || (data[2] == 5 && data[3] == 6) || (data[2] == 7 && data[3] == 8))
}

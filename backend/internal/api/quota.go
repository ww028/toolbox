package api

import (
	"context"
	"errors"
	"fmt"
	"net/http"

	"github.com/ww028/toolbox/backend/internal/store"
)

// quotaError 表示这次写入会让账号超出存储配额。
type quotaError struct {
	Used  int64
	Quota int64
	Need  int64
}

func (e *quotaError) Error() string {
	return fmt.Sprintf("存储空间不足：已用 %s / %s，本次需要 %s。删除一些文件后重试。",
		humanBytes(e.Used), humanBytes(e.Quota), humanBytes(e.Need))
}

// checkQuota 在写入前预检。用量实时汇总，不做账本累加，因此不存在漂移。
func (s *Server) checkQuota(ctx context.Context, uid string, add int64) error {
	if add <= 0 || s.quota == nil {
		return nil
	}
	u, err := s.quota.UsageOf(ctx, uid, s.defaultQuota)
	if err != nil {
		return err
	}
	if u.UsedBytes+add > u.QuotaBytes {
		return &quotaError{Used: u.UsedBytes, Quota: u.QuotaBytes, Need: add}
	}
	return nil
}

// writeQuotaError 只在错误确实是配额超限时才写响应，返回是否已处理。
func writeQuotaError(w http.ResponseWriter, err error) bool {
	var qErr *quotaError
	if !errors.As(err, &qErr) {
		return false
	}
	writeError(w, http.StatusRequestEntityTooLarge, "quota_exceeded", qErr.Error())
	return true
}

func humanBytes(n int64) string {
	const unit = 1024
	if n < unit {
		return fmt.Sprintf("%d B", n)
	}
	div, exp := int64(unit), 0
	for v := n / unit; v >= unit && exp < 3; v /= unit {
		div *= unit
		exp++
	}
	return fmt.Sprintf("%.1f %cB", float64(n)/float64(div), "KMGT"[exp])
}

// baseUsage 取一次账号当前用量，供批量上传时累计判断，避免每个文件都查一次库。
// quota 未装配时返回一个不可能超出的上限，等价于关闭配额。
func (s *Server) baseUsage(ctx context.Context, uid string) (store.Usage, error) {
	if s.quota == nil {
		return store.Usage{QuotaBytes: 1 << 62}, nil
	}
	return s.quota.UsageOf(ctx, uid, s.defaultQuota)
}

func (s *Server) quotaInfo(w http.ResponseWriter, r *http.Request) {
	u, err := s.quota.UsageOf(r.Context(), ownerOf(r), s.defaultQuota)
	if err != nil {
		writeServerError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, u)
}

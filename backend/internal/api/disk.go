package api

import (
	"net/http"
	"os"
	"strconv"
	"strings"
	"syscall"
)

// freeDiskBytes 返回 path 所在文件系统的可用字节数。
func freeDiskBytes(path string) (int64, error) {
	var st syscall.Statfs_t
	if err := syscall.Statfs(path, &st); err != nil {
		return 0, err
	}
	return int64(st.Bavail) * int64(st.Bsize), nil
}

// diskGuard 在写入前看一眼剩余空间，低于 MIN_FREE_DISK_MB 就拒绝。
//
// 这台机器上 toolbox 与 wallet / trip / website 共用同一个分区和同一个 MySQL，
// 一旦被写满，倒霉的不只是 toolbox：MySQL 写入失败会让其他站点一起 500。
// 所以宁可提前拒绝上传，也不要等 InnoDB 报 No space left on device。
func (s *Server) diskGuard(w http.ResponseWriter) bool {
	if s.minFreeDisk <= 0 {
		return true
	}
	free, err := freeDiskBytes(s.transferDir)
	if err != nil {
		// 查不到就放行：监控失灵不应该把服务锁死
		return true
	}
	if free >= s.minFreeDisk {
		return true
	}
	writeError(w, http.StatusInsufficientStorage, "disk_full", "服务器存储空间不足，已暂停上传，请联系管理员")
	return false
}

// envMiB 读取以 MB 为单位的环境变量，返回字节数。
func envMiB(key string, def int64) int64 {
	if v, err := strconv.ParseInt(strings.TrimSpace(os.Getenv(key)), 10, 64); err == nil && v >= 0 {
		return v << 20
	}
	return def << 20
}

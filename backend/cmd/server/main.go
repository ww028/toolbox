package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/ww028/toolbox/backend/internal/api"
	"github.com/ww028/toolbox/backend/internal/auth"
	"github.com/ww028/toolbox/backend/internal/service"
	"github.com/ww028/toolbox/backend/internal/store"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	dsn := getenv("MYSQL_DSN", store.DefaultDSN())
	if err := store.EnsureDatabase(dsn); err != nil {
		log.Fatalf("初始化数据库失败: %v", err)
	}

	st, err := store.Open(dsn)
	if err != nil {
		log.Fatalf("连接数据库失败: %v", err)
	}
	defer func() { _ = st.Close() }()

	if err := st.Migrate(ctx); err != nil {
		log.Fatalf("执行数据库迁移失败: %v", err)
	}

	maxMB := 10
	if v, err := strconv.Atoi(os.Getenv("MAX_UPLOAD_MB")); err == nil && v > 0 {
		maxMB = v
	}
	maxUploadBytes := int64(maxMB) << 20

	// 电子书单独控制上限，不受 Markdown / 图片的 10MB 限制
	ebookMB := 200
	if v, err := strconv.Atoi(os.Getenv("EBOOK_MAX_MB")); err == nil && v > 0 {
		ebookMB = v
	}
	maxEbookBytes := int64(ebookMB) << 20
	svc := service.New(st, maxUploadBytes)

	transferMB := 200
	if v, err := strconv.Atoi(os.Getenv("TRANSFER_MAX_MB")); err == nil && v > 0 {
		transferMB = v
	}
	transferDir := getenv("TRANSFER_DIR", "./data/transfers")
	transferMaxBytes := int64(transferMB) << 20

	authSvc, err := auth.NewFromEnv()
	if err != nil {
		log.Fatalf("初始化登录能力失败: %v", err)
	}

	aiCfg := api.NewAIConfigFromEnv()
	// 从管理后台同步服务端 AI 密钥（初始拉取一次后每 30 秒刷新，env 兜底）。
	api.StartAIKeySync(ctx, aiCfg)

	// 新账号的默认存储配额；已单独配额的账号不受影响
	quotaMB := 200
	if v, err := strconv.Atoi(os.Getenv("DEFAULT_QUOTA_MB")); err == nil && v > 0 {
		quotaMB = v
	}
	defaultQuotaBytes := int64(quotaMB) << 20

	port := getenv("PORT", "18080")
	srv := &http.Server{
		Addr:              getenv("LISTEN", "0.0.0.0") + ":" + port,
		Handler:           api.NewRouter(svc, maxUploadBytes, maxEbookBytes, authSvc, st, st, aiCfg, st, transferDir, transferMaxBytes, st, defaultQuotaBytes, st, st, st),
		ReadHeaderTimeout: 5 * time.Second,
		// 中转站默认允许 200 MB，慢速网络下 60 秒读不完请求体
		ReadTimeout:  10 * time.Minute,
		WriteTimeout: 10 * time.Minute,
		IdleTimeout:  90 * time.Second,
	}

	go func() {
		log.Printf("backend listening on %s (max upload %dMB, max ebook %dMB)", srv.Addr, maxMB, ebookMB)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("监听失败: %v", err)
		}
	}()

	<-ctx.Done()
	log.Println("正在关闭服务")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Printf("关闭服务失败: %v", err)
	}
}

func getenv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

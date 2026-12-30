# 在线工具箱 · tool.allenwei.top

React、TypeScript、Vite 前端配 Go 和 MySQL。区分纯前端版与服务器版。需求涉及文件、账号或转换服务时，先核对支持的运行模式。

## 改动入口

- 在 [路由](frontend/src/router/index.tsx) 定位页面，查看 `frontend/src/pages/`、`frontend/src/tools/` 及共用的 `components/`、`lib/`。保留两种模式的入口可见性与不可用提示。
- 服务端从 [路由注册](backend/internal/api/router.go) 进入。业务与存储分别在 `backend/internal/service/`、`backend/internal/store/`。数据库变更查看 `backend/migrations/`。登录回调见 [sso.go](backend/internal/api/sso.go)，注意 `/api/v1` 前缀。
- Office 转换和人脸增强依赖独立的 `office-worker/` 与 `face-worker/`。验证文件处理时使用合成样例，检查缺少 Worker、超限或处理失败时的反馈。

## 启动与验收

1. 在 `frontend/` 使用 pnpm，首次运行 `pnpm install`。纯前端用 `pnpm dev:local`，服务器版用 `pnpm dev`。前端默认 5173，[代理](frontend/vite.config.ts) 将 `/api` 发往本机 18080，避免与其他服务共用端口。
2. 服务器版先按 [后端说明](backend/README.md) 配置本地 MySQL 和独立文件目录，在 `backend/` 运行 `go run ./cmd/server`。不要用线上数据库测试迁移。
3. 前端运行 `pnpm typecheck` 和 `pnpm build`。影响双版本时再跑 `pnpm build:local`，分别检查 `dist/` 和 `dist-local/` 对应行为。后端在 `backend/` 运行 `go test ./...`。检查用户文件隔离、本地数据持久化和下载结果。

构建、Nginx 代理及可选服务配置见 [README](README.md)。在 personal 工作区跨站联调时可查 `../AGENTS.md`、`../PROJECTS.md` 和 `../ARCHITECTURE.md`。

# Toolbox

自托管的工具站。第一个工具是 **Markdown 阅读器**：把 Markdown 渲染成接近飞书文档的阅读体验，支持上传、检索、目录、代码高亮、公式和任务勾选。

完全开源（MIT），任何人都可以自行部署。

![阅读页](docs/assets/reader.png)

## 功能

- **上传**：拖拽或点选，多文件、逐文件校验结果
- **阅读**：GFM（表格 / 任务列表）、代码高亮（shiki 按语言懒加载）、KaTeX 公式、图片懒加载
- **导航**：左侧目录随滚动高亮，字号 / 正文宽度 / 深浅色可调
- **管理**：搜索、改名、下载原文、删除
- **勾选**：列表项与表格里的 `[ ]` 都能点，状态写回 Markdown 并持久化
- **去重**：同一内容重复上传不会产生副本

## 技术栈

| 层 | 技术 |
|---|---|
| 前端 | Vite + React 19 + TypeScript，react-markdown + remark/rehype + shiki |
| 后端 | Go（标准库 net/http）+ MySQL 8 |
| 部署 | Docker Compose（Nginx + Go + MySQL） |

## 快速部署（Docker）

```bash
git clone https://github.com/ww028/toolbox.git
cd toolbox

cp .env.example .env          # 按需修改数据库密码
docker compose up -d --build
```

打开 <http://localhost:8080>。

首次启动后端会自动建库建表（可能要等 MySQL 初始化完，`docker compose logs -f backend` 可看进度）；数据存在 `mysql-data` 卷里，`docker compose down` 不会丢，`down -v` 删卷才会清空。

`.env.example` 里可改的项：

| 变量 | 默认 | 说明 |
|---|---|---|
| `WEB_PORT` | `8080` | 宿主机访问端口 |
| `MYSQL_ROOT_PASSWORD` | `change-me-root` | MySQL root 密码 |
| `MYSQL_USER` / `MYSQL_PASSWORD` | `toolbox` / `change-me` | 应用账号（后端 DSN 自动复用） |
| `MAX_UPLOAD_MB` | `10` | 单文件上传上限 |

## 本地开发

前置：Go 1.24+、Node 22+、pnpm 10+、MySQL 8。先确认版本：

```bash
go version        # go1.24 以上
node -v           # v22 以上
corepack enable   # 没装 pnpm 时先开 corepack
pnpm -v           # 10 以上
mysql --version   # 8.0 以上
```

### 1. 准备 MySQL

本机已有 MySQL 可跳过。没有的话用 Docker 起一个：

```bash
docker run -d --name toolbox-mysql -p 3306:3306 \
  -e MYSQL_ROOT_PASSWORD=root -e MYSQL_DATABASE=toolbox mysql:8.4
```

库表不用手动建：后端启动时若库不存在会自动 `CREATE DATABASE`，再按 `backend/migrations/` 里的 SQL 建表。

### 2. 后端（终端 A）

```bash
cd backend
go run ./cmd/server
```

默认连 `root:@tcp(127.0.0.1:3306)/toolbox`（root 免密）。如果你的 MySQL 有密码或不在 3306，改 DSN：

```bash
MYSQL_DSN='root:你的密码@tcp(127.0.0.1:3306)/toolbox?charset=utf8mb4&parseTime=true&loc=Local' go run ./cmd/server
```

看到 `backend listening on :18080` 就是起来了，可以先验证接口：

```bash
curl http://127.0.0.1:18080/api/v1/files   # 期望 {"items":[],"page":1,"pageSize":20,"total":0}
```

### 3. 前端（终端 B）

```bash
cd frontend
pnpm install
pnpm dev
```

打开 <http://localhost:5173>。开发态 `/api` 由 Vite 代理到 `127.0.0.1:18080`，改了后端端口要同步改 `frontend/vite.config.ts` 里的 proxy。

### 不用 Docker 的正式部署

```bash
# 后端：编译成单文件，DSN 指向你的库
cd backend && go build -o ../toolbox-server ./cmd/server && MYSQL_DSN='...' ../toolbox-server

# 前端：静态产物
cd frontend && pnpm build   # 输出 frontend/dist
```

把 `dist/` 交给 Nginx 托管，并把 `/api/` 反代到后端即可。`frontend/nginx.conf` 就是一份现成配置（SPA 回退 + `/api/` 反代 + 32m 上传上限），可以直接照抄改域名。

## 常见问题

- **上传报 413**：超过 `MAX_UPLOAD_MB`，若走 Nginx 还要同步调大 `client_max_body_size`，两处一起改。
- **页面能开但接口 404 / 请求失败**：后端端口（默认 `18080`）与 `vite.config.ts` 里的 proxy 不一致；默认没用 `8080` 是因为它常被别的服务占用。
- **连不上 MySQL**：`localhost` 在部分系统会走 IPv6 导致 `connection refused`，把 DSN 里的主机写成 `127.0.0.1`。
- **compose 起来后 502**：MySQL 首次初始化较慢，等健康检查通过；`docker compose logs -f backend` 看是否在重试连库。
- **Windows**：用 Git Bash 或 WSL 执行上面的命令，DSN 写法相同。

## 配置

后端全部通过环境变量配置：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `18080` | 监听端口 |
| `MYSQL_DSN` | `root:@tcp(127.0.0.1:3306)/toolbox?charset=utf8mb4&parseTime=true&loc=Local` | 连接串 |
| `MAX_UPLOAD_MB` | `10` | 单文件大小上限 |

前端构建期可选 `VITE_API_BASE`，默认 `/api/v1`（同域部署无需设置）。

## API

统一前缀 `/api/v1`：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/files` | 列表，支持 `q` / `page` / `pageSize` |
| POST | `/files` | 上传，`multipart/form-data`，字段 `files` |
| GET | `/files/{id}` | 详情（含正文） |
| GET | `/files/{id}/raw` | 下载原文 |
| PATCH | `/files/{id}` | 改名 |
| PUT | `/files/{id}/content` | 保存正文，`baseRevision` 乐观锁 |
| DELETE | `/files/{id}` | 删除 |

错误统一为 `{"error":{"code":"...","message":"..."}}`。

## 目录结构

```
toolbox/
├── docs/         需求、技术方案、截图
├── frontend/     Vite + React 前端
├── backend/      Go 服务（cmd / internal / migrations）
└── docker-compose.yml
```

新增一个工具：在 `frontend/src/tools/<slug>/` 建目录，并在 `tools/registry.ts` 注册一条元数据。

## 设计约定

1. 前端只有一个出网口 `frontend/src/lib/api`，页面不直接写接口地址。
2. 后端只承担需要跨设备的能力，纯本地能完成的（如渲染）放前端。
3. 渲染管线不开启 `rehype-raw`，Markdown 内的 HTML 按文本处理，规避 XSS。

## 文档

- 需求：`docs/product/markdown-reader.md`
- 技术方案：`docs/architecture/markdown-reader.md`

## License

[MIT](LICENSE)

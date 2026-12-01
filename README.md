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

首次启动后端会自动建库建表；数据存在 `mysql-data` 卷里，`docker compose down` 不会丢，删卷才会清空。

## 本地开发

前置：Go 1.24+、Node 22+、pnpm 10+、本地 MySQL 8。

```bash
# 后端（默认 127.0.0.1:3306，root 免密，库名 toolbox，启动时自动创建）
cd backend
MYSQL_DSN='root:@tcp(127.0.0.1:3306)/toolbox?charset=utf8mb4&parseTime=true&loc=Local' go run ./cmd/server

# 前端
cd frontend
pnpm install
pnpm dev
```

打开 <http://localhost:5173>。开发态 `/api` 由 Vite 代理到后端。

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

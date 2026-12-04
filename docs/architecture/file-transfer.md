# 文件中转站 与 首页导航 技术方案

## 目标

1. 新增仅服务器版可用的「文件中转站」：登录后上传任意文件，生成短期公开链接与二维码，到期自动失效；支持查看、复制链接和删除。
2. 工具数量达到 10 个后，首页增加分类与搜索，避免卡片变成一条长清单。

## 文件中转站

### 范围

| 能力 | 说明 |
|---|---|
| 上传 | 登录后上传单个任意类型文件；可选 1 小时 / 1 天 / 7 天有效期 |
| 公开访问 | `/t/{token}` 公开页面展示文件名、大小、过期时间与下载按钮，无需登录 |
| 管理 | 「我的上传」列表，展示文件名、大小、过期时间；可复制链接、打开公开页、删除 |
| 清理 | 到期后列表与公开访问均不可用；上传/列表/公开访问时顺手清理过期记录与磁盘文件，并每小时后台清理一次 |

### 不做

- 不做密码保护、一次性下载、下载次数限制、断点续传。
- 不做用户配额与杀毒扫描。
- 不做纯前端版本：纯前端版没有服务端存储，入口会显示「需要服务器版」。
- 不把文件存 MySQL BLOB：大文件放磁盘，数据库只存元数据。

### 存储

- 磁盘目录：`TRANSFER_DIR`，默认 `./data/transfers`；部署时建议指向独立数据盘。
- 文件名为随机 token（32 字节 hex），不使用原始文件名做路径，避免路径穿越。
- 数据库表 `transfer_file`：`id / owner / token / filename / mime / size / created_at / expires_at`，token 唯一索引、owner 与 expires_at 普通索引。
- 上传先写 `.tmp` 再 `rename`，失败时删除临时文件。

### API

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/v1/transfers` | 登录；multipart `file` + `expiresIn`（`1h`/`1d`/`7d`）；返回 token、path、过期时间 |
| GET | `/api/v1/transfers` | 登录；列出自己的未过期上传 |
| DELETE | `/api/v1/transfers/{id}` | 登录；删除自己的上传与磁盘文件 |
| GET | `/api/v1/public/transfers/{token}` | 公开；返回文件名、大小、MIME、过期时间 |
| GET | `/api/v1/public/transfers/{token}/raw` | 公开；下载文件，`Content-Disposition: attachment` |

- 单文件上限 `TRANSFER_MAX_MB`，默认 200 MB；请求体上限为文件上限 + multipart 余量。
- 服务端整请求读写超时放宽到 10 分钟，避免慢速网络传不完 200 MB；Nginx 模板同步使用 `client_max_body_size 256m` 与 `proxy_read_timeout / proxy_send_timeout 600s`。
- 响应不返回磁盘路径；公开响应设置 `X-Robots-Tag: noindex` 与 `Referrer-Policy: no-referrer`。
- 下载使用 `http.ServeContent`，支持 Range 与正确的 `Content-Length`。

### 前端

- 路由 `/tools/file-transfer`，仅在服务器版显示上传与管理；纯前端版显示说明。
- 上传成功后展示完整链接、复制按钮、二维码（qrcode 懒加载）与打开公开页入口。
- 公开页路由 `/t/:token`，不要求登录；加载元数据失败时显示「链接不存在或已过期」。
- 管理列表与公开页都不展示 token 以外的账号信息。

## 首页分类与搜索

- `ToolMeta` 增加 `category` 与可选的 `requiresServer`。
- 分类：阅读、图片、文件、开发。
- 首页增加搜索框与分类胶囊；按名称/描述匹配，空结果显示提示。
- 纯前端版对 `requiresServer` 的工具显示「仅服务器版」徽标，仍可点开查看说明。

## 验收标准

1. 上传 3 MB PDF 得到链接；无 Cookie 访问公开页可看到文件名/大小/过期时间并成功下载，下载内容与原文件一致。
2. 管理列表能看到该文件；删除后公开页与下载均 404，磁盘文件被移除。
3. 过期时间选择 1 小时/1 天/7 天写入数据库；手动把过期时间改到过去后，列表与公开访问均不可见。
4. 超过 `TRANSFER_MAX_MB` 返回 413，不留下临时文件。
5. 纯前端版入口显示「需要服务器版」，不发起上传请求。
6. 首页可按分类筛选与搜索，工具数量与注册表一致；窄屏卡片单列、无横向滚动。
7. `go test ./...`、两版前端构建通过；浏览器实测无新增控制台报错。

## 方案评审记录

| 检查项 | 结论与修订 |
|---|---|
| 存储位置 | 初版想继续用 MySQL BLOB；大文件会顶到 `max_allowed_packet`，改为磁盘 + 元数据表。 |
| 链接 token | 文档分享存 hash，但中转站需要在列表里再次复制链接；折中为存原始随机 token，不存用户信息。 |
| 路径安全 | 磁盘文件名只用随机 token，原始文件名仅用于展示与下载头。 |
| 清理时机 | 只靠定时任务会让过期链接最多多活一小时；增加上传/列表/公开访问时顺手清理。 |
| 纯前端版 | 没有服务端存储，明确显示不可用，不伪造本地链接。 |
| 首页规模 | 10 个工具后侧栏仍可用，但首页必须提供搜索与分类。 |

评审结论：通过，按本方案实施。

## 实施进度

- [x] 迁移与存储
- [x] 上传/列表/删除/公开下载 API
- [x] 中转站前端与公开页
- [x] 首页分类与搜索
- [x] 构建、接口与浏览器实测

## 实施记录

- 后端：`backend/migrations/0008_transfer.sql`、`backend/internal/store/transfers.go`、`backend/internal/api/transfer.go`；路由在 `backend/internal/api/router.go`，配置读取在 `backend/cmd/server/main.go`。
- 前端：`frontend/src/tools/file-transfer/`、`frontend/src/pages/TransferPage.tsx`、`frontend/src/lib/api/transfer.ts`、`frontend/src/lib/format.ts`。
- 注册与导航：`frontend/src/tools/registry.ts` 增加 `category` / `requiresServer`，首页按名称与描述搜索、按分类筛选；`frontend/src/router/index.tsx` 增加 `/tools/file-transfer` 与公开页 `/t/:token`。
- 上传入口使用可见的原生文件选择控件，同时支持把文件拖入上传面板；纯前端版不渲染任何上传控件，只显示「需要服务器版」。
- 公开下载页路由不经过登录守卫；下载响应带 `Content-Disposition: attachment`，公开元数据与下载均设置 `X-Robots-Tag: noindex`。

## 浏览器与接口实测（2026-12-04）

环境：服务器版前端 `19426`（`/api` 代理到 `19423`）、纯前端版 `19421`、Go 后端 `19423`；浏览器视口 1168×791，另用 582px 窄屏侧栏标签验证响应式。

| 验收项 | 结果 | 证据 |
|---|---|---|
| 3 MB 文件上传并生成链接 | 通过 | 页面出现「链接已生成」、完整链接与二维码；有效期显示 1 天 |
| 无 Cookie 访问公开页 | 通过 | `/t/{token}` 展示文件名、3.0 MB、到期时间与下载按钮 |
| 公开下载内容一致 | 通过 | 通过 `19426` 下载 3,145,728 字节，与原文件 `cmp` 一致，MD5 均为 `b982ac0f74bacec0f35133ee95b9f049` |
| 管理列表 / 复制链接 / 删除 | 通过 | 列表显示大小与剩余时间；复制按钮变为「已复制」；确认删除后列表与结果卡片清空 |
| 删除后公开访问失效 | 通过 | 元数据与 raw 均返回 404，磁盘文件与数据库记录被移除 |
| 1 小时 / 1 天 / 7 天有效期 | 通过 | JSON 返回 `expiresAt - createdAt` 分别为 1h、24h、168h |
| 过期清理 | 通过 | 手动把 `expires_at` 改到过去后，列表为空、公开访问 404、磁盘文件与记录被清除 |
| 超限 413 且无残留 | 通过 | 以 `TRANSFER_MAX_MB=1` 启动临时实例上传 3 MB，返回 413 `file_too_large`，目录未创建、数据库无记录 |
| 纯前端版禁用态 | 通过 | 首页显示「仅服务器版」徽标；工具页显示「需要服务器版」，页面无文件输入与网络请求 |
| 首页分类与搜索 | 通过 | 10 个工具；分类「图片」显示 3 个；搜索「PDF」显示 1 个；搜索「二维码」命中 2 个（名称 + 描述） |
| 窄屏布局 | 通过 | 582px 下首页单列、分类胶囊自动换行、`scrollWidth == viewport`，无横向滚动 |
| 构建与控制台 | 通过 | `npm run typecheck`、`npm run build`、`npm run build:local` 通过；页面仅有 React Router 既有的 `HydrateFallback` 警告，无新增报错 |

## 已知限制与未验证项

- Nginx 默认 `client_max_body_size` 小于中转站上限；部署时需同步调大，否则大文件会在网关层先返回 413。
- 200 MB 上限、超时/断流、并发上传、移动端 Safari 与真实手机视口未做实测。
- 不做配额、下载次数限制、一次性下载、断点续传与杀毒扫描；链接持有者均可下载。
- 清理依赖「上传/列表/公开访问时顺手清理 + 每小时后台清理」，过期后最迟约一小时被彻底删除，但在此之前公开访问已按 `expires_at` 拒绝。

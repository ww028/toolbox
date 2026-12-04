# Markdown 阅读器 · 技术方案

> 版本：v1（首个可用版本）
> 状态：待评审 → 开发中
> 关联：`docs/product/markdown-reader.md`（需求）、`docs/adr/`

## 1. 目标与非目标

### 目标

1. 首页提供 Markdown 阅读器入口，进入后是**文件列表**。
2. 支持**拖拽上传**与**点击选择文件**上传，可一次选多个。
3. 列表中点击某个文件进入**阅读页**，按接近飞书文档的排版渲染。
4. 支持 GFM（表格、任务列表、删除线）、代码高亮、数学公式、目录导航、字号/宽度/主题调节。
5. 前后端闭环：文件持久化在服务端，刷新、换设备访问结果一致。

### 非目标（本期明确不做）

- 用户登录、权限、多人协作（先跳过，接口按单租户设计，后续可加 `user_id` 列扩展）。
- 在线编辑、保存修改（原设计为只读；现已支持，见「编辑器升级（2026-12-04）」）。
- 分享链接、评论、收藏。
- 移动端深度适配（保证可用，不专门优化）。

## 2. 总体架构

```
浏览器
  ├─ 首页 /            入口卡片
  ├─ /tools/markdown-reader        文件列表 + 上传
  └─ /tools/markdown-reader/:id    阅读页
        │  fetch (JSON / multipart)
        ▼
Vite dev proxy  /api → 127.0.0.1:18080
        ▼
Go HTTP 服务
  api       路由、参数校验、错误映射
  service   业务规则：标题提取、大小/类型限制、去重
  store     MySQL 访问（唯一 SQL 出口）
        ▼
MySQL  toolbox.document
```

**存储决策**：Markdown 正文字段直接存 MySQL `LONGTEXT`，不上对象存储。原因是单文件体量小（限制 10MB）、需要按标题检索、且省去一套文件服务。将来体量变大，把 `content` 换成 `object_key` 即可，接口不变。

**部署形态**：后端 `go run ./cmd/server`（:8080），前端 `pnpm dev`（:5173）。同机开发，跨域由 Vite 代理消除，后端不写 CORS。

## 3. 数据模型

```sql
CREATE TABLE document (
  id           BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  title        VARCHAR(200)  NOT NULL,           -- 展示标题，取自首个 H1，否则文件名
  filename     VARCHAR(255)  NOT NULL,           -- 原始文件名
  content      LONGTEXT      NOT NULL,           -- 原始 Markdown 文本
  size         INT UNSIGNED  NOT NULL,           -- 字节数
  checksum     CHAR(64)      NOT NULL,           -- SHA-256(内容)，用于去重
  revision     INT UNSIGNED  NOT NULL DEFAULT 0,  -- 正文版本号，每次保存 +1，用作乐观锁
  created_at   DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_checksum (checksum),
  KEY idx_updated (updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
```

要点：

- `content` 存 UTF-8 原文，不做二次转义；渲染安全由前端负责（见 §6.4）。
- `checksum` 唯一索引实现**幂等上传**：同内容重复上传返回已有记录，不产生副本。
- 预留扩展位：加登录时补 `owner_id BIGINT` + 联合索引，不改表结构主体。

## 4. API 契约

统一前缀 `/api/v1`，请求与响应均为 JSON（上传为 multipart），时间为 RFC3339。

错误统一结构：

```json
{ "error": { "code": "file_too_large", "message": "单个文件不能超过 10MB" } }
```

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/files` | 列表，支持 `q`（标题/文件名模糊）、`page`、`pageSize` |
| POST | `/files` | 上传，`multipart/form-data`，字段 `files`（可多个） |
| GET | `/files/{id}` | 详情，含 `content` |
| GET | `/files/{id}/raw` | 下载原文，`text/markdown; charset=utf-8` |
| PATCH | `/files/{id}` | 改名，body `{ "title": "..." }` |
| PUT | `/files/{id}/content` | 保存正文，body `{ "content": "...", "baseRevision": 0 }`，版本冲突返回 409 |
| DELETE | `/files/{id}` | 删除，成功 204 |

### 4.1 列表

```
GET /api/v1/files?q=redis&page=1&pageSize=20
```

```json
{
  "items": [{
    "id": 3,
    "title": "Redis 持久化笔记",
    "filename": "redis.md",
    "size": 4821,
    "createdAt": "2026-12-01T15:02:11+08:00",
    "updatedAt": "2026-12-01T15:02:11+08:00"
  }],
  "total": 12,
  "page": 1,
  "pageSize": 20
}
```

`page` 默认 1，`pageSize` 默认 20、上限 100；越界参数回落到默认值而不是报错。

### 4.2 上传

```
POST /api/v1/files
Content-Type: multipart/form-data
files: <binary> (可重复)
```

- 允许扩展名：`.md`、`.markdown`、`.mdown`、`.txt`（按内容类型无法可靠判断，以扩展名 + UTF-8 校验为准）。
- 单文件 ≤ 10MB，单次请求 ≤ 20MB（`http.MaxBytesReader` 兜底）。
- 非 UTF-8 内容拒绝，返回 `invalid_encoding`。
- 响应 201：

```json
{
  "items": [{ "id": 4, "title": "...", "filename": "a.md", "size": 120, ... }],
  "duplicated": [{ "id": 4 }]   // 命中去重的条目，前端提示“已存在”
}
```

单个文件失败不影响同批其他文件：失败项进 `failures` 数组（`filename` + `code` + `message`），整体仍 200/201。

### 4.3 详情 / 改名 / 删除

- 详情返回 summary 字段 + `content`。
- 改名：`title` 去空白后长度 1–200，否则 400 `invalid_title`。
- 删除：不存在返回 404 `not_found`；成功 204 无 body。

### 4.4 保存正文（勾选任务）

```
PUT /api/v1/files/{id}/content
{ "content": "...", "baseRevision": 3 }
```

- 前端只改动了勾选标记（`[ ]` ↔ `[x]`，3 个字符等长），所以不传全文 diff，直接提交整篇正文，逻辑简单、不会破坏其他内容。
- `baseRevision` 与库里 `revision` 不一致时返回 409 `conflict`，前端回滚并提示刷新；成功后 `revision + 1`。
- 新内容会重算 checksum，若与另一篇文档相同返回 409 `checksum_conflict`（唯一索引兜底）。

## 5. 后端设计

### 5.1 分层

```
cmd/server/main.go     读环境变量、建连接池、执行迁移、启动、优雅退出
internal/api           handler：解析请求 → 调 service → 写 JSON/错误
internal/service       业务规则：标题提取、校验、去重语义
internal/store         SQL：List/Get/Create/UpdateTitle/Delete，返回领域对象
migrations             embed 的建表脚本，启动时幂等执行
```

- `store` 暴露接口 `Store`，MySQL 实现为 `mysqlStore`，便于测试替换。
- 迁移用 `CREATE TABLE IF NOT EXISTS` + `schema_migrations` 记录版本，启动自动执行，不引第三方迁移库。

### 5.2 标题提取

优先级：正文首个 `# 标题` → 文件名去掉扩展名 → `未命名文档`。跳过代码块内的 `#`（简易状态机扫描行首，遇到 ``` 切换围栏状态）。

### 5.3 配置

| 环境变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `18080` | 监听端口（8080 常被本机其他服务占用） |
| `MYSQL_DSN` | `root:@tcp(127.0.0.1:3306)/toolbox?charset=utf8mb4&parseTime=true&loc=Local` | 连接串 |
| `MAX_UPLOAD_MB` | `10` | 单文件上限 |

启动时若数据库不存在，先 `CREATE DATABASE IF NOT EXISTS toolbox`（用 DSN 去掉库名连接一次）。

### 5.4 错误码

`invalid_argument` / `unsupported_type` / `file_too_large` / `invalid_encoding` / `invalid_title` / `not_found` / `internal`。HTTP 状态与语义对齐：400 / 413 / 415 / 404 / 500。

## 6. 前端设计

### 6.1 路由

| 路径 | 页面 |
|---|---|
| `/` | 首页，工具卡片入口 |
| `/tools/markdown-reader` | 文件列表 + 上传区 |
| `/tools/markdown-reader/:id` | 阅读页 |

### 6.2 组件划分

```
tools/markdown-reader/
├── index.tsx            列表页：查询、上传、删除、跳转
├── ReaderPage.tsx       阅读页：取详情、渲染、目录联动
├── components/
│   ├── UploadZone.tsx   拖拽 + 点击选择，进度与失败提示
│   ├── FileTable.tsx    列表表格：标题/大小/时间/操作
│   ├── MarkdownView.tsx 渲染管线封装
│   ├── TocPanel.tsx     目录，IntersectionObserver 高亮
│   └── ReaderToolbar.tsx 字号、宽度、主题切换
```

### 6.3 渲染管线

`react-markdown` + 插件：

| 能力 | 方案 |
|---|---|
| 基础解析 | `react-markdown`（内部 remark-parse + remark-rehype） |
| GFM | `remark-gfm`：表格、任务列表、删除线、自动链接 |
| 公式 | `remark-math` + `rehype-katex` + `katex/dist/katex.min.css` |
| 代码高亮 | `shiki` core 按需加载：内核/主题/语言包全部动态 import，某语言首次出现才拉对应语法包；`github-light` / `github-dark` 双主题，异步高亮 + 结果缓存 |
| 锚点 | `rehype-slug`，heading 自带 id，供目录跳转 |
| 目录 | 解析 mdast 顶层 heading（h2/h3），生成 `TocItem[]` |
| 表格内勾选框 | 扩展：单元格开头的 `[ ]` / `[x]` 渲染为只读勾选框（GFM 的 task list 只对列表项生效） |
| 源码编辑区 | CodeMirror 6：Markdown 语法高亮、列表自动续号、Tab 缩进、撤销/重做、搜索、Ctrl/Cmd+S 保存；工具栏覆盖常用格式 |
| 所见即所得编辑区 | Milkdown 7（commonmark + GFM + history + listener）：直接编辑渲染后的标题、列表、任务列表、表格、引用、代码与链接；每次变更实时序列化为 Markdown 写回草稿 |
| 中文输入法兼容 | 行首列表标记的全角写法归一化为 ASCII（全角空格、`。．` 句点、`０-９` 数字、`－＋＊` 符号），如 `1.　内容`、`１。　内容`、`－　内容`；替换保持字符数不变，不影响任务勾选偏移；代码围栏内不处理 |

说明：`1.23`（标记后没有分隔空格）不是 Markdown 列表；表格单元格内不支持块级列表。

自定义组件：`code`（语言标签 + 复制按钮 + 长代码折叠）、`img`（圆角 + lazy + 加载失败占位）、`a`（外链 `target=_blank rel=noopener noreferrer`）、`table`（横向滚动容器）。

### 6.4 安全

- 默认**不开启** `rehype-raw`，Markdown 内嵌 HTML 按文本处理，天然规避 XSS。若后续要支持 HTML 块，必须先接 `rehype-sanitize` 白名单。
- 后端返回的 `content` 仅通过 React 渲染，不做 `dangerouslySetInnerHTML`。
- 上传只接受文本，服务端校验 UTF-8，避免二进制文件撑爆渲染。

### 6.5 观感（“像飞书”）

通过设计令牌实现，不抄第三方 CSS：正文最大宽 760px、行高 1.75、字号可调 14–19px、标题层级间距、引用块左侧 3px 竖线 + 浅底、表格仅横向浅边框、行内代码灰底圆角、代码块深底圆角 + 顶部工具条、图片圆角居中。

### 6.6 前端分包

- 阅读页单独打包（路由 `lazy`），`react-markdown`、`katex`、`shiki`、CodeMirror、Milkdown 不进列表页首屏
- 首屏 JS：约 330KB（gzip 105KB）；阅读页包：约 548KB（gzip 188KB）
- 所见即所得编辑器独立分包：约 348KB（gzip 108KB），进入编辑且选择该模式时才加载
- 语言语法包各自独立 chunk，按需下载（如 `cpp` 只在高亮 C++ 代码时才请求）

### 6.7 状态与错误

- 列表：`loading / ready / error` 三态，上传后局部刷新而不是整表重拉。
- 上传：逐个文件展示状态（等待/上传中/成功/失败），拖拽区高亮。
- 阅读页：404 显示“文件不存在”，并提供返回列表入口。

## 编辑器升级（2026-12-04）

编辑区从原生 `textarea` 升级为双模式，进入编辑默认使用所见即所得：

- 所见即所得（Milkdown）：直接编辑渲染后的内容，支持标题、粗体/斜体/删除线、引用、有序/无序列表、任务列表、表格、链接、行内代码与代码块；工具栏 14 个按钮，含撤销/重做；Ctrl/Cmd+S 保存。
- 源码（CodeMirror 6）：Markdown 语法高亮、列表自动续号、Tab 缩进、撤销/重做、Ctrl/Cmd+F 搜索、Ctrl/Cmd+S 保存。
- 顶部工具栏切换「所见即所得 / 源码」；所见即所得默认单栏全宽，源码模式默认带右侧预览。
- 段落开头输入 `[] `、`[ ] ` 或 `[x] ` 会直接转成任务列表项；已有文档里这类写法（包括被转义成 `\[]` 的）在进入所见即所得时自动转成任务列表。
- 保存按钮与 Ctrl/Cmd+S 都有明确反馈：保存成功后自动回到阅读模式，顶部显示绿色「✓ 已保存」提示 3 秒；无改动时退出编辑并提示「内容没有变化」；保存失败才停留在编辑模式。
- 所见即所得编辑时锁定页面滚动，只保留编辑区内部滚动条，避免页面与编辑区同时出现两个滚动条。
- 编辑内容实时序列化为 Markdown 写回草稿，保存、预览、导出 HTML、任务勾选逻辑全部复用；所见即所得独立分包，按需加载。
- 全角空格/句点的列表兼容继续生效；预览归一化保持字符数不变，任务勾选偏移不受影响。

回验（本地版 `19421` 与服务器版 `19426`，浏览器实测）：

- 进入编辑默认出现 `.md-wysiwyg`，工具栏 14 个按钮；源码模式切回 `.cm-editor`，内容保持一致。
- 选中全部内容点「粗体」出现 8 个 `<strong>`，点「撤销」恢复为 0；表格与任务列表正常渲染。
- 点击任务项左侧勾选框，`data-checked` 从 `false` 变为 `true`，源码模式序列化为 `* [x] 任务项`；保存后阅读页勾选状态保留。
- 在列表项末尾回车自动新增同级列表项；`Cmd+S` 保存后状态变为「已保存」；取消编辑后阅读模式正常。
- `[] sdds`、`\[] sdds` 进入所见即所得后都转成任务列表项；新建段落输入 `[] ` 会立即生成空任务项。
- 无改动点击保存会退出编辑并提示「内容没有变化」；修改后保存会回到阅读模式，并显示绿色「✓ 已保存」提示 3 秒；服务器版保存接口无报错。
- 长文编辑时 `body` 为 `overflow: hidden`，页面无外层滚动条，只有编辑区内部滚动；退出编辑后页面滚动恢复。
- `1.　全角空格列表` 等全角写法在阅读与预览中正常渲染；编辑器与预览无横向滚动，控制台无新增报错。
- `pnpm typecheck`、`pnpm build`、`pnpm build:local` 通过。

已知限制：所见即所得模式下公式按源码文本显示（阅读/预览仍用 KaTeX 渲染）；代码块暂不做语法高亮；Markdown 序列化可能把 `-` 列表统一为 `*`、表格分隔行压缩为 `| - |`。

## 7. 验收标准

1. 首页可见“Markdown 阅读器”入口，点击进入列表页。
2. 拖拽 `.md` 文件到上传区、或点击选择文件，均能成功入库并在列表出现。
3. 上传非 `.md` 文件、超大文件、非 UTF-8 文件时，有明确中文错误提示，且不影响其他文件。
4. 点击列表条目进入阅读页，正文完整渲染：标题、列表、表格、任务列表、代码块（带高亮与复制）、公式、图片。
5. 阅读页左侧目录可点击跳转，滚动时当前章节高亮。
6. 刷新页面、重启服务后数据仍在（MySQL 持久化）。
7. `cd backend && go build ./...`、`cd frontend && pnpm build` 均通过。
8. 编辑模式支持「所见即所得 / 源码」切换；所见即所得可直接编辑标题、列表、任务列表、表格与代码块，工具栏格式化、撤销/重做与 Ctrl/Cmd+S 保存可用；`[]` / `[ ]` 写法能转成任务列表；保存有明确提示；编辑时只保留一个滚动条；源码模式保留语法高亮与列表自动续号。

## 8. 里程碑

| 阶段 | 内容 |
|---|---|
| M1 | 技术文档（本文） |
| M2 | 后端：建表 + 上传/列表/详情/删除接口，curl 自测 |
| M3 | 前端：列表页 + 上传 + 阅读页渲染 |
| M4 | 联调：真实文件走通全链路，构建通过 |

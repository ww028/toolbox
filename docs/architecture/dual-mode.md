# 双形态与数据访问层

> 状态：**阶段 1–3 均已实现**（纯前端版、邮箱验证码登录 + 账号隔离、共享只读链接）。
> 目标：同一份代码同时支持「纯前端单机版」和「服务器多用户版」，不分分支维护。

## 1. 为什么不分分支

两种形态共享渲染管线、目录、勾选、搜索、UI 组件，差异只有「数据存哪儿」和「谁能访问」。分两个分支意味着每次改阅读器都要改两遍，很快会漂移。因此用**构建期开关 + 仓储接口**：

- `VITE_MODE=local` → 纯前端版，产物 `dist-local`，`base: './'`，hash 路由
- 默认（未设置） → 服务器版，产物 `dist`，`/api/v1` + 登录

## 2. 仓储接口

`frontend/src/lib/repo/types.ts` 定义 `DocumentRepository`：

```
listFiles(params) -> FilePage
getFile(id) -> FileDetail
uploadFiles(files) -> UploadResult
renameFile(id, title) -> FileSummary
saveContent(id, content, baseRevision) -> FileDetail   // 乐观锁，冲突抛 409
deleteFile(id) -> void
downloadFile(id, filename) -> void
exportAll?() / importAll?(file)                        // 仅本地版实现
```

`lib/repo/index.ts` 按 `VITE_MODE` 注入实现，页面只 `import { repo, capabilities }`，不做模式判断。

| 实现 | 位置 | 说明 |
|---|---|---|
| `httpRepository` | `repo/http.ts` | 包装 `lib/api/client.ts`，同源 Cookie 自动携带 |
| `localRepository` | `repo/local.ts` | IndexedDB（库名 `toolbox-local`，store `docs` + `meta`） |

## 3. 纯前端版的关键约定

- **字段与服务器一致**：`id / title / filename / size / revision / createdAt / updatedAt / content / checksum`，勾选的乐观锁逻辑两端相同
- **纯函数共享**：`lib/doc.ts` 提供 `extractTitle`、`contentChecksum`（对实际保存正文的 UTF-8 字节求 SHA-256）和 `isMarkdownFile`。
- **去重**：上传、导入和编辑在写事务里使用 `checksum` 索引检查重复；编辑在同一事务内校验 `revision`。IndexedDB v2 首次打开会校正旧摘要；若旧库已存在同正文的多个文件，保留各自的 ID。升级时需关闭仍占用数据库的旧版标签页。
- **备份**：纯前端版用 `exportAll` / `importAll` 导出、导入单个 JSON（含正文）；服务器版可导出当前账号的 Markdown 正文 JSON，但不提供覆盖式导入。
- **路由**：本地版用 hash 路由，静态托管无需重写规则；`file://` 打开时 IndexedDB 会被浏览器禁用，此时报「请用静态服务器打开」，不静默失败
- **能力声明**：`capabilities = { canExport, canImport, canShare, canLogin, canSync }`，两版都可导出；覆盖式导入仅纯前端版；共享/登录仅服务器版

## 4. 服务器版（阶段 2 起）

沿用 `model-hub` 的认证内核：邮箱 6 位验证码 → HMAC 签名 Cookie（`toolbox_session`），`uid = HMAC(AUTH_UID_SALT, "email:"+email)[:32]`，鉴权本身不依赖用户表、不依赖 Redis。

已实现：`/api/v1/auth/{request,verify,dev-login,me,logout}`、`requireAuth` 中间件、`owner` 过滤（列表/详情/改名/保存/删除/下载全部带 owner）、首个账号自动认领无主文档。

`0004_first_account_claim.sql` 建立实例唯一的认领记录。账号登记、无主文档改归属和认领完成标记一并提交，事务失败不签发会话。升级时若已有账号，认领资格保留给登记时间唯一最早的账号；若多个账号并列最早，关闭自动认领，剩余无主文档需管理员核实归属。迁移不会改动已有归属。

本地联调（暂无发信通道）：
```bash
AUTH_DEV_LOGIN=1 AUTH_DEV_CODE=1 go run ./cmd/server
```
登录页会出现「跳过验证码，直接登录」，接口 `/auth/me` 返回 `devLoginEnabled: true` 时前端才展示该入口。

数据层改动：

- `document` 增加 `owner`，唯一索引改为 `(owner, checksum)`
- 新增 `account(uid, email, role, created_at, last_login_at)`，只用于管理员与存量认领审计
- 新增 `share_token_hash`（共享链接），只存 SHA-256

所有文档查询强制带 `owner`，避免越权。

## 5. 共享只读链接（阶段 3）

- `POST /api/v1/files/{id}/share` 生成 32 位 token，返回 `/s/<token>`；再次调用即轮换
- `DELETE /api/v1/files/{id}/share` 撤销
- `GET /api/v1/share/{token}` 无鉴权，只返回 title/filename/content
- 分享页 `Referrer-Policy: no-referrer` + `X-Robots-Tag: noindex`，页面不出现改名/下载/勾选入口
- 前端：列表行「分享」→ 弹窗生成链接、复制、撤销；`/s/<token>` 公开页复用 Markdown 渲染与目录，清单只读（checkbox disabled）
- 轮换语义：每次点「分享」都会生成新 token 并让旧链接失效，弹窗里明确提示
- 纯前端版 `canShare = false`，列表不出现分享入口

## 6. 验收清单

- [x] `pnpm build` / `pnpm build:local` 均通过，类型检查无报错
- [x] 纯静态产物上传 → 列表 → 阅读 → 勾选写回 → 刷新保留
- [x] 导出备份入口可用（notice 提示）
- [x] 服务器版页面行为不变（走 HttpRepository）
- [x] 邮箱验证码登录（dev-login 可跳过发信）、账号登记与 owner 隔离
- [x] 首个账号自动认领存量文档；第二个账号看不到别人的文件
- [x] 共享只读链接：生成 → 未登录读取 → 撤销后 404；纯前端版不显示入口

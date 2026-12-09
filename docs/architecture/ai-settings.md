# AI 设置中心 技术方案

## 目标

把分散在电子书阅读器与出行清单里的 AI 配置收敛到一个独立菜单页，统一管理：

- 请求地址（Base URL）
- 模型
- API Key

项目里所有使用 AI 的地方都从这份配置读取，不再各自维护一套设置表单。

## 双形态

| 形态 | 行为 |
|---|---|
| 纯前端版 | 页面可编辑 Base URL、模型、API Key；Key 只存当前浏览器 |
| 服务器版 | 模型与请求地址由服务端统一配置；用户可选填个人 Key，加密存服务端，只影响自己的 AI 请求 |

服务器版默认使用 `SILICONFLOW_*` 环境变量。个人 Key 仅加密保存在服务端，保存后不回显，AI 请求仍走服务端代理，浏览器不再携带 Key。

## 页面与菜单

- 侧栏在工具列表下方新增「AI 设置」菜单，路由 `/settings/ai`
- 纯前端版页面字段：
  - 请求地址：默认 `https://api.siliconflow.cn/v1`
  - 模型：可输入或从常用模型中选择
  - API Key：密码输入，留空表示沿用已保存 Key
  - 记住 Key：不勾选只存 sessionStorage
  - 保存按钮与成功/失败提示
  - 清除当前地址的 Key
- 服务器版页面展示服务端 AI 是否启用、当前模型与接收方（可用 `/api/v1/ai/config`），不可编辑。

## 共享存储

新增 `frontend/src/lib/ai/settings.ts`，作为唯一配置模块：

- 设置：`toolbox-ai-settings`
- Key：`toolbox-ai-keys` / `toolbox-ai-session-keys`（按 Base URL 分开）
- 同意记录：`toolbox-ai-consent`
- 兼容旧数据：
  - 旧电子书设置 `toolbox-ebook-ai-*`
  - 旧出行清单设置 `toolbox-packing-ai-*`
  - 首次读取时迁移到新键，旧键不删除，避免升级丢失 Key

## 使用方改造

| 使用方 | 改造 |
|---|---|
| 出行清单 AI 整理 | 删除弹窗内的 AI 设置表单，改为读取共享配置；未配置时提示并跳转「AI 设置」 |
| 电子书 AI 阅读 | 删除阅读器设置面板内的地址/模型/Key 表单，读取共享配置；面板保留当前配置摘要与「前往 AI 设置」入口 |
| 服务器版 | 两处继续走服务端 AI 代理，页面只读展示服务端配置 |

## 文件规划

- 新增 `frontend/src/lib/ai/settings.ts`
- 新增 `frontend/src/pages/AiSettings.tsx` 与页面样式
- 修改 `frontend/src/router/index.tsx`：新增 `/settings/ai`
- 修改 `frontend/src/layouts/DefaultLayout.tsx`：侧栏新增菜单
- 修改 `frontend/src/tools/ebook-reader/Reader.tsx` 与 `ai/client.ts`：改用共享配置
- 修改 `frontend/src/tools/packing-list/components/AiOrganizeDialog.tsx`：移除内嵌设置
- 删除 `frontend/src/tools/ebook-reader/ai/settings.ts`、`frontend/src/tools/packing-list/ai/settings.ts`

## 服务器版个人 Key

服务器版允许登录用户填写自己的 SiliconFlow Key，使用自己的额度；模型与请求地址仍由服务端统一控制，用户只能覆盖 Key。

### 优先级

个人 Key > 服务端 `SILICONFLOW_API_KEY`；两者都没有时 AI 接口返回 `ai_disabled`。个人 Key 只用于当前账号的请求，不影响其他账号。

### 数据模型

迁移 `0012_user_ai_key.sql` 新增：

```sql
CREATE TABLE IF NOT EXISTS account_ai_key (
  uid        VARCHAR(64)  PRIMARY KEY,
  ciphertext TEXT         NOT NULL,
  nonce      VARCHAR(32)  NOT NULL,
  updated_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

只存密文与 nonce，不存明文；没有任何回读 Key 的接口。

### 加密

- 新增 `USER_AI_KEY_SECRET` 环境变量；为空或少于 16 字符表示不开放个人 Key，建议使用 32 字节随机值。
- AES-256-GCM，12 字节随机 nonce，密钥由 `SHA-256(USER_AI_KEY_SECRET)` 派生，AAD 绑定 uid，避免密文被换到其他账号。
- 轮换 `USER_AI_KEY_SECRET` 会使旧密文无法解密，用户需要重新填写；服务端此时回退服务端 Key，没有服务端 Key 则提示重新保存个人 Key。

### 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| PUT | `/api/v1/ai/key` | 登录；请求体 `{ "key": "..." }`；加密保存，只返回 `{ "userKeySet": true }`，不回显 Key |
| DELETE | `/api/v1/ai/key` | 登录；删除个人 Key，回退服务端 Key |
| GET | `/api/v1/ai/config` | 增加 `userKeyEnabled`（服务端是否开放个人 Key）与 `userKeySet`（当前账号是否已设置），不返回 Key |

请求体限制 4 KB；Key 为空或超过 512 字符返回 400；未配置 `USER_AI_KEY_SECRET` 时 PUT/DELETE 返回 503 `user_key_disabled`。

### AI 请求选 Key

- `resolveAIKey(uid)`：有个人 Key 且解密成功时使用个人 Key；否则使用服务端 Key；都没有时返回 503 `ai_disabled`。
- 解密失败按未设置个人 Key 处理并回退服务端 Key；日志记录 `keySource=server_fallback`，错误提示会要求重新保存个人 Key。
- 每用户限流、并发限制与日志字段不变；日志记录 `keySource=user|server|server_fallback`，不记录 Key、正文或书名。
- 上游 401 按来源区分提示：个人 Key 认证失败、服务端 Key 认证失败、个人 Key 无法解密已回退；403 提示当前 Key 无权使用该模型，便于区分 Key 失效与模型权限问题。

### 页面

- 服务器版「AI 设置」在服务端配置下方增加「个人 API Key」：
  - 状态：已保存个人 Key / 未设置（使用服务端 Key）
  - 密码输入 + 保存；已设置时提供清除（二次确认）
  - 文案：Key 只加密保存在服务端，保存后不回显；模型与请求地址仍由服务端统一配置
  - 未配置 `USER_AI_KEY_SECRET` 时显示「服务端未开启个人 Key」，不展示输入框
- 纯前端版页面逻辑不变。
- 电子书 AI 与出行清单 AI 的可用状态改为「服务端 Key 已配置 或 已保存个人 Key」。

### 边界

- 不提供 Key 回读、导出；数据库备份包含密文。
- 不支持自定义 Base URL 或模型，避免服务端代理变成 SSRF 跳板或不受控模型入口。
- 生产必须 HTTPS；HTTP 部署下不建议开放个人 Key。
- AI 同意弹窗的接收方与发送范围不变，仍是同一个 SiliconFlow 服务。

## 验收标准

1. 侧栏出现「AI 设置」，可进入页面。
2. 纯前端版保存地址、模型、Key 后刷新仍保留；记住 Key 控制 session/local。
3. 出行清单 AI 整理直接使用该配置，弹窗内不再出现请求地址/模型/Key。
4. 电子书 AI 阅读直接使用该配置，设置面板不再出现地址/模型/Key 表单。
5. 旧版电子书或出行清单配置首次读取后自动迁移。
6. 服务器版未配置 `USER_AI_KEY_SECRET` 时不显示个人 Key 输入，PUT/DELETE 返回 503。
7. 配置后保存个人 Key，`GET /ai/config` 返回 `userKeySet:true`，不回显 Key；电子书与出行清单请求使用个人 Key（mock 上游核对 Authorization）。
8. 清除个人 Key 后回退服务端 Key；服务端 Key 也未配置时返回 `ai_disabled`。
9. 服务端 Key 未配置但个人 Key 已设置时，两处 AI 仍可用。
10. 日志、错误响应与浏览器请求不出现明文 Key（首次保存请求除外）。
11. 390px 与 1440px 下页面无横向溢出，构建与测试通过。

## 实施进度

- [x] 共享 AI 配置模块与旧数据迁移
- [x] AI 设置菜单与页面
- [x] 出行清单、电子书改造
- [x] 构建与浏览器验收
- [x] 验收记录回写
- [x] 个人 Key 迁移与 store
- [x] 加密与 AI 选 Key
- [x] PUT/DELETE 接口与 config 字段
- [x] AI 设置页个人 Key 区块
- [ ] 个人 Key 浏览器验收（19423 未配置 AUTH_SECRET / USER_AI_KEY_SECRET，待启用登录与加密密钥后验证）

## 个人 Key 验证记录（2026-12-09）

- 后端单测覆盖：AES-GCM 加解密往返、uid 绑定、错误密钥无法解密、个人 Key 优先于服务端 Key、无 Key 时回退、解密失败回退标记、PUT/DELETE 接口、config 的 `userKeyEnabled` / `userKeySet` 字段，且响应不回显 Key。
- 上游认证错误已按 Key 来源区分：`user` / `server` / `server_fallback`；403 单独提示模型权限。
- `go test ./...` 通过。
- `pnpm typecheck`、`pnpm build:local`、`pnpm build` 通过。
- 19421 纯前端版 `/settings/ai` 浏览器实测：标题、请求地址、模型、API Key 正常渲染，无错误；本地模式不出现「个人 API Key」分区。
- 未测：服务器版页面保存/清除个人 Key 的浏览器交互，以及真实请求头使用个人 Key 的端到端验证；当前 19423 未启用登录能力（`AUTH_SECRET` 为空）且未配置 `USER_AI_KEY_SECRET`。

## 验收记录（2026-12-08）

构建：

- `pnpm typecheck`、`pnpm build:local`、`pnpm build` 通过。

纯前端版（390×844）：

- 移动端抽屉中出现「AI 设置」，进入 `/settings/ai`；模型为下拉选择，默认沿用项目现有模型，另有「自定义模型」入口。
- 预置旧版 `toolbox-ebook-ai-settings` 与旧 Key 后首次打开页面：页面显示旧模型与「已保存 Key」，并自动写入新的 `toolbox-ai-settings` / `toolbox-ai-keys`。
- 修改模型为 `Qwen/Qwen2.5-14B-Instruct`、Key 为 `sk-new` 后保存，提示「已保存，电子书 AI 与出行清单 AI 都会使用这份配置」；刷新后配置保留。
- 勾选「记住 Key」时 Key 写入 localStorage；不勾选时写入 sessionStorage。
- 出行清单「AI 整理」弹窗中已无请求地址、模型、Key 输入（数量为 0）；mock 请求头为 `Bearer sk-new`，预览与创建流程正常。
- 电子书打开测试 EPUB 后，设置面板显示「AI 配置已统一到『AI 设置』页面管理」、当前模型与「前往 AI 设置」链接；面板中密码输入框数量为 0。
- 页面无横向溢出。

服务器版（390×844）：

- `/settings/ai` 只读展示「服务端 AI 未配置」，不出现 Key 或请求地址输入框；提示通过 `SILICONFLOW_*` 环境变量配置。

未测：真实 SiliconFlow 调用与限流；本轮使用 mock 验证配置读取与请求头。

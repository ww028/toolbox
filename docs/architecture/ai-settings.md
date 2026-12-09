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
| 服务器版 | 页面只读展示「由服务端统一配置」，不出现 Key 与请求地址输入框 |

服务器版继续使用 `SILICONFLOW_*` 环境变量，避免第三方 Key 出现在前端界面或浏览器请求中。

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

## 验收标准

1. 侧栏出现「AI 设置」，可进入页面。
2. 纯前端版保存地址、模型、Key 后刷新仍保留；记住 Key 控制 session/local。
3. 出行清单 AI 整理直接使用该配置，弹窗内不再出现请求地址/模型/Key。
4. 电子书 AI 阅读直接使用该配置，设置面板不再出现地址/模型/Key 表单。
5. 旧版电子书或出行清单配置首次读取后自动迁移。
6. 服务器版页面不出现 Key 输入框，并展示服务端配置状态。
7. 390px 与 1440px 下页面无横向溢出，构建与测试通过。

## 实施进度

- [x] 共享 AI 配置模块与旧数据迁移
- [x] AI 设置菜单与页面
- [x] 出行清单、电子书改造
- [x] 构建与浏览器验收
- [x] 验收记录回写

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

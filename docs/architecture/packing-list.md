# 出行清单 技术方案

> AI 整理（粘贴文本自动分类）见 [packing-list-ai.md](./packing-list-ai.md)。

## 目标

提供一个按场景维护的可复用物品清单工具：用户为「商务出差 / 休闲旅行 / 露营」等场景建立清单，出行前逐项勾选，完成时集中查看未带物品，并把每次检查结果保存为历史记录。

同一份前端代码同时支持两种形态，遵循 [dual-mode.md](./dual-mode.md)：

- **纯前端版**：数据存浏览器 IndexedDB，支持单 JSON 导出/导入
- **服务器版**：数据存 MySQL，按登录账号（`owner`）隔离，跨设备可用

## 范围

### 本次实现

| 能力 | 说明 |
|---|---|
| 清单库 | 场景卡片列表；显示物品数、当前检查进度、上次检查摘要 |
| 新建清单 | 空白创建，或从内置模板一键生成 |
| 清单定义 | 名称、分组（证件/衣物/电子等）、物品（名称、数量，数量默认 1） |
| 查看清单 | 只读展示分组与物品；未开始的清单显示「开始检查」 |
| 检查模式 | 按分组勾选物品；粘性进度条；「只看未带」筛选 |
| 中断续检 | 勾选状态实时持久化，退出后再次进入可继续 |
| 完成检查 | 展示「已带 X / 未带 Y」与未带明细；确认后写入历史并清空当前勾选 |
| 重置 | 清空当前勾选，不写历史，二次确认 |
| 历史记录 | 按时间倒序查看每次检查的名称、时间、已带/总数、未带项；支持删除单条 |
| 内置模板 | 商务出差、休闲旅行、露营 3 个模板 |
| 备份 | 两版都支持导出单个 JSON（含清单与历史）；只有纯前端版支持覆盖式导入 |
| 分享链接 | 服务器版可为清单生成公开只读链接；对方无需登录即可查看清单定义，并可复制到自己的清单 |
| 移动端 | 复用全局移动顶栏与抽屉；勾选行大触控区、底部完成操作 |

### 不做

- 不做多人实时协作、出行提醒推送。
- 不做物品拖拽排序、分组折叠记忆、OCR/语音录入。
- 不做云端图片或附件；清单只存文本。
- 服务器版支持导出当前账号的清单与历史 JSON，但不提供覆盖式导入（整库回滚由数据库备份脚本负责）。

## 技术选型

- 前端：React 19 + TypeScript + Vite，路由懒加载，不进入首页首包。
- 本地存储：IndexedDB 新库 `toolbox-checklists`，复用 `lib/repo/idb.ts` 的 `request` / `transaction`。
- 服务器存储：MySQL 5.7+，沿用 `internal/store` 的 `MySQL` 实现与迁移机制。
- 状态保存：勾选变化防抖 300ms 提交；页面卸载前不强制同步，允许丢失最后一次未提交的勾选（下一次操作会覆盖）。
- 完成检查：由服务端根据“清单定义 + 当前勾选”生成快照，避免客户端伪造统计；本地版在同库事务内完成。
- 分类：`registry.ts` 新增 `life`（生活）分类，首页筛选同步增加。

## 数据模型

### 前端类型

```ts
export type ChecklistItem = {
  id: string
  name: string
  qty?: string
}

export type ChecklistGroup = {
  id: string
  name: string
  items: ChecklistItem[]
}

export type Checklist = {
  id: number
  name: string
  groups: ChecklistGroup[]
  revision: number
  checked: Record<string, boolean>
  startedAt: string | null
  createdAt: string
  updatedAt: string
  itemCount: number
  packedCount: number
  lastRun?: RunSummary | null
}

export type RunSummary = {
  id: number
  completedAt: string
  total: number
  packed: number
  uncheckedCount: number
}

export type ChecklistRun = RunSummary & {
  checklistId: number
  checklistName: string
  startedAt: string | null
  unchecked: Array<{ groupName: string; itemName: string; qty?: string }>
}

export type ChecklistDraft = {
  name: string
  groups: ChecklistGroup[]
}
```

- 物品 ID 由前端生成（`crypto.randomUUID()`），在清单内唯一。
- `checked` 以物品 ID 为键；删除物品后遗留的键不参与统计。
- `revision` 只用于清单定义（名称/分组/物品）的乐观锁，勾选状态更新不递增版本。

### 服务端表结构

```sql
CREATE TABLE IF NOT EXISTS checklist (
  id               BIGINT AUTO_INCREMENT PRIMARY KEY,
  owner            VARCHAR(128) NOT NULL,
  name             VARCHAR(128) NOT NULL,
  payload          JSON NOT NULL,
  state            JSON NULL,
  state_started_at DATETIME NULL,
  revision         INT NOT NULL DEFAULT 1,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_checklist_owner (owner, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS checklist_run (
  id            BIGINT AUTO_INCREMENT PRIMARY KEY,
  checklist_id  BIGINT NOT NULL,
  owner         VARCHAR(128) NOT NULL,
  name          VARCHAR(128) NOT NULL,
  started_at    DATETIME NULL,
  completed_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  total         INT NOT NULL,
  packed        INT NOT NULL,
  snapshot      JSON NOT NULL,
  KEY idx_checklist_run (owner, checklist_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

`payload` 结构：

```json
{
  "version": 1,
  "groups": [
    { "id": "g1", "name": "证件", "items": [{ "id": "i1", "name": "身份证", "qty": "1" }] }
  ]
}
```

`state` 结构：

```json
{ "checked": { "i1": true } }
```

`snapshot` 结构：

```json
{ "unchecked": [{ "groupName": "证件", "itemName": "护照", "qty": "1" }] }
```

### 本地库结构

IndexedDB `toolbox-checklists`：

| Store | keyPath | 说明 |
|---|---|---|
| `checklists` | `id`（autoIncrement） | 清单定义 + 当前勾选状态 |
| `runs` | `id`（autoIncrement） | 完成检查的历史，`checklistId` 建索引 |
| `meta` | `key` | 自增序号等元数据 |

本地版 `checklists` 记录与接口返回结构一致，时间字段使用 ISO 字符串。

## 接口契约（服务器版）

所有接口要求登录，`owner` 从会话派生，不接受客户端传入。

| 方法 | 路径 | 请求体 | 响应 |
|---|---|---|---|
| GET | `/api/v1/checklists` | - | `{ items: Checklist[] }`（含 `itemCount`/`packedCount`/`lastRun`） |
| POST | `/api/v1/checklists` | `{ name, groups }` | `Checklist` |
| GET | `/api/v1/checklists/{id}` | - | `Checklist` |
| PUT | `/api/v1/checklists/{id}` | `{ name, groups, baseRevision }` | `Checklist`，版本不一致返回 `409 conflict` |
| DELETE | `/api/v1/checklists/{id}` | - | `204` |
| PUT | `/api/v1/checklists/{id}/state` | `{ checked: Record<string, boolean> }` | `Checklist`（首次保存时写入 `startedAt`） |
| DELETE | `/api/v1/checklists/{id}/state` | - | `204` |
| POST | `/api/v1/checklists/{id}/complete` | - | `ChecklistRun`，并清空当前状态 |
| GET | `/api/v1/checklists/{id}/runs` | - | `{ items: ChecklistRun[] }` |
| DELETE | `/api/v1/checklists/{id}/runs/{runId}` | - | `204` |
| POST | `/api/v1/checklists/{id}/share` | - | `{ token, path }`，重复调用轮换令牌，旧链接失效 |
| DELETE | `/api/v1/checklists/{id}/share` | - | `204`，撤销后旧链接立即失效 |
| GET | `/api/v1/share/checklist/{token}` | - | 公开只读；`{ name, groups, itemCount }`，不含勾选进度、历史与归属 |

### 分享链接

- 仅服务器版提供；纯前端版没有公开存储，`canShare=false`，不显示分享入口。
- 数据库中只存 token 的 SHA-256（`checklist.share_token_hash`），公开链接本身是唯一凭证。
- 分享内容只包含清单定义（名称、分组、物品、数量），不包含当前勾选、历史记录和账号信息。
- 公开页 `/s/checklist/:token` 只读展示；登录用户可点「加到我的清单」，服务端按当前账号创建一份副本，重置勾选状态、不带历史，名称保持原样。
- 链接长期有效，分享者可随时撤销或重新生成；再次生成会让旧链接立即失效。

### 校验与错误

| 场景 | 处理 |
|---|---|
| 名称去空格后为空 | `400 invalid_argument`，提示「清单名称不能为空」 |
| 分组/物品名称为空 | `400 invalid_argument`，提示具体位置 |
| 物品 ID 重复或为空 | `400 invalid_argument` |
| `baseRevision` 与当前不一致 | `409 conflict`，提示「清单已被其他页面修改，请刷新后重试」 |
| 清单不存在或不属于当前账号 | `404 not_found` |
| 请求体非法 JSON | `400 invalid_argument` |
| 勾选状态包含已删除物品 | 服务端忽略未知 ID，不报错 |

## 数据流

### 纯前端版

1. 页面加载 → 打开 `toolbox-checklists` → 读取全部清单与历史。
2. 新建/编辑 → 写入 `checklists`；`revision` 自增。
3. 勾选 → 内存更新 + 300ms 防抖写回 `checklists.state`；首次写入记录 `startedAt`。
4. 完成 → 同一事务内生成 `runs` 快照并清空 `state`。
5. 导出 → 汇总清单与历史为单个 JSON；导入 → 校验格式后覆盖现有数据。

### 服务器版

1. 页面加载 → `GET /checklists`（含上次检查摘要）。
2. 进入详情 → `GET /checklists/{id}`。
3. 勾选 → `PUT /checklists/{id}/state`（防抖）。
4. 完成 → `POST /checklists/{id}/complete`，服务端计算并写历史，返回快照。
5. 历史 → `GET /checklists/{id}/runs`。

## 前端模块划分

```
frontend/src/tools/packing-list/
├── index.tsx              # 清单库：卡片、空态、新建、导入导出
├── ChecklistPage.tsx      # 详情：查看 / 检查 / 编辑 / 历史
├── types.ts               # 领域类型
├── templates.ts           # 3 个内置模板
├── repository.ts          # 按 VITE_MODE 注入本地或 HTTP 实现
├── local-store.ts         # IndexedDB 实现
├── style.css
└── components/
    ├── ChecklistCard.tsx
    ├── ChecklistDialog.tsx    # 新建（含模板选择）
    ├── ChecklistEditor.tsx    # 名称 / 分组 / 物品编辑
    ├── CheckItemRow.tsx       # 勾选行
    ├── ProgressHeader.tsx     # 进度、筛选、重置
    ├── CompleteDialog.tsx     # 完成确认与未带明细
    └── HistoryPanel.tsx       # 历史列表与删除
``` 

- `repository.ts` 暴露统一接口：`list`、`get`、`create`、`update`、`remove`、`saveState`、`resetState`、`complete`、`listRuns`、`removeRun`、`exportAll?`、`importAll?`。
- 页面只依赖 `checklistRepository`，不直接判断 `isLocalMode`。
- HTTP 实现放在 `frontend/src/lib/api/checklists.ts`，沿用 `BASE` + `parseError`。

## 交互细节

### 清单库

- 桌面 3 列、平板 2 列、手机单列。
- 卡片：名称、物品数、当前检查进度（进行中时）、上次检查时间与未带数量。
- 空态只显示一句创建提示；模板选择只在「新建清单」弹窗里出现，避免被误认为默认清单。

### 详情页

三种状态互斥：

| 状态 | 行为 |
|---|---|
| 查看 | 只读展示分组与物品；顶部摘要卡提供「开始检查 / 继续检查」与「编辑清单」；编辑态可删除物品/分组、添加物品/分组 |
| 检查 | 勾选行、进度条、「只看未带」筛选、「重置」；底部「完成本次检查」 |
| 编辑 | 新建清单后直接进入编辑态；名称、分组、物品增删改；保存后回到查看态 |

- 新建（含模板创建）完成后不直接进入只读页，而是进入编辑态，用户可以先删除模板里不需要的物品、补充自己的物品，保存后再开始检查。
- 查看态摘要卡始终提供「编辑清单」入口，不必回到页面顶部找按钮。

- 勾选行整行可点，移动端最小高度 48px；显示名称与数量。
- 物品编辑行：名称与数量在同一行，数量使用窄数字输入框，右侧为删除图标；删除物品或分组都要二次确认，不再提供备注字段；模板物品与新增物品数量默认填 1。
- 进度条固定在详情页顶部（不遮住全局顶栏）。
- 完成弹窗先展示未带明细，确认后才写历史；取消则保留当前勾选。
- 历史 Tab 显示时间、已带/总数、未带数量；点击展开未带明细；删除需确认。

### 模板

| 模板 | 分组 |
|---|---|
| 商务出差 | 证件、电子设备、衣物、洗漱、工作资料 |
| 休闲旅行 | 证件、衣物、洗漱、电子、药品 |
| 露营 | 装备、炊具、食物、衣物、安全用品 |

模板只预填名称与物品，创建后为普通清单，可自由修改。

## 边界与异常

| 场景 | 处理 |
|---|---|
| 空清单（0 个物品） | 允许保存；检查页提示「先添加物品再开始检查」 |
| 清单名称重复 | 允许，不做唯一约束 |
| 名称过长 | 前后端限制 64 个字符，超出提示 |
| 删除清单 | 二次确认，连带删除历史 |
| 删除单条历史 | 二次确认 |
| 离线/接口失败 | 页面保留当前数据，提示错误；重新操作可重试 |
| 多标签页同时编辑 | 定义保存走 `revision` 乐观锁，冲突提示刷新；勾选状态以最后一次提交为准 |
| 历史快照 | 完成时复制清单名称与未带项，后续编辑/删除物品不影响历史 |
| 本地数据被清空 | 提示「数据只存在当前浏览器，建议定期导出备份」 |
| IndexedDB 不可用 | 提示改用静态服务器打开或更换浏览器，不静默失败 |
| 导入 JSON 非法 | 提示格式错误，不覆盖现有数据 |
| 配额 | 清单为纯文本，不计入 200MB 媒体配额；用量统计不变 |

## 验收标准

1. 新建空白清单，添加分组与物品（含数量），刷新后数据仍在。
2. 从 3 个模板创建，分组与物品符合模板，可继续编辑。
3. 详情的查看/检查/编辑三态切换正确；检查态勾选实时更新进度。
4. 中途退出再进入可继续检查，已勾选项保留。
5. 「只看未带」筛选只显示未勾选项。
6. 完成检查展示未带明细；确认后历史新增一条，当前勾选清空。
7. 历史展开内容与完成时一致；删除历史后列表更新。
8. 「重置」清空勾选但不产生历史。
9. 纯前端版导出 JSON 后再导入，清单与历史完整恢复；非法 JSON 不覆盖现有数据。
10. 服务器版两个账号的清单互不可见；重启后端后数据仍在。
11. 390px 移动端：无页面级横向溢出，勾选行可点，进度与底部操作可达。
12. 桌面 1440px：布局正常，无横向溢出。
13. `go build ./...`、`go test ./...`、`pnpm build:local`、`pnpm build` 通过。

## 方案评审记录

| 检查项 | 结论与修订 |
|---|---|
| 存储形态 | 本地版用 IndexedDB；服务器版用 MySQL，全部查询带 `owner`，满足账号绑定与跨设备。 |
| 数据结构 | 采用 JSON 文档而不是 4 张关系表：清单嵌套层级固定、体量小、编辑整体提交；历史单独表存放快照。 |
| 勾选状态 | 与清单定义分列存放，避免每次勾选都递增定义版本；状态保存允许最后写入生效。 |
| 完成逻辑 | 服务端根据定义 + 状态计算快照，避免客户端伪造；本地版在同一 IndexedDB 事务内完成。 |
| 并发 | 定义保存用 `revision` 乐观锁；勾选状态不参与版本锁，符合单账号使用场景。 |
| 历史 | 只存完成时的名称与未带项快照，不依赖后续清单变更。 |
| 配额 | 纯文本清单不计入图片/文档配额，避免改动现有用量统计。 |
| 备份 | 两版都可导出单 JSON；覆盖式导入仅纯前端版，服务器版整库回滚沿用数据库备份脚本。 |
| 移动端 | 复用全局移动壳；勾选行 ≥48px，底部完成按钮固定并预留安全区。 |
| 模板入口 | 列表页和空态都不展示模板卡，模板只作为「新建清单」弹窗里的选项，避免用户误以为模板是默认清单。 |

评审结论：通过，按本方案实施。

## 实施进度

- [x] 后端迁移、store、API 与路由
- [x] 前端类型、模板与双形态数据层
- [x] 清单库与详情页
- [x] 检查 / 完成 / 历史
- [x] 本地导入导出
- [x] 构建、测试与双形态浏览器验收
- [x] 文档进度与验收记录回写

## 验收记录（2026-12-07）

构建与单测：

- `go test ./...`、`go build ./...` 通过；新增 store / api 单测覆盖计数、未带快照、状态清洗与清单校验。
- `pnpm typecheck`、`pnpm build:local`、`pnpm build` 通过。
- 本地后端重启后 `0011_checklists.sql` 已执行，`checklist`、`checklist_run` 两张表存在。

纯前端版 `http://127.0.0.1:19421/#/tools/packing-list`：

- 空态不出现模板卡，只提示点击「新建清单」；新建弹窗内提供空白清单与 3 个模板（17 / 16 / 20 件物品）。
- 选择「露营」模板后名称自动填充为「露营」，创建成功；返回列表后只显示这张清单，页面不再出现任何模板卡。
- 从「商务出差」模板创建后直接进入编辑态：5 个分组、17 件物品，每组都有「添加物品」，每件物品右侧都有删除图标。
- 390px 编辑行实测：名称输入框 172px、数量输入框 72px（`type=number`）、删除图标 40×40，三者在同一行，无备注字段，无横向溢出。
- 模板生成的 17 个数量输入框全部默认值为 1；新增物品默认数量也是 1；保存后查看页每件物品显示 `×1`。
- 点击删除图标弹出确认「确定要从『证件』中删除『身份证』吗？」；取消后仍为 17 件，确认后变为 16 件；删除分组同样有二次确认。
- 在「证件」组新增「充电线」并填写数量 2，保存后首组为「工牌 / 行程单 / 充电线×2」，总数仍为 17，页面无备注内容。
- 查看态摘要卡提供「编辑清单」入口，可再次进入编辑；空白创建同样直接进入编辑态。
- 390px 编辑态无横向溢出，物品删除与添加按钮高度均为 40px。
- 从「商务出差」创建后进入详情：5 个分组、17 件物品；「开始检查」后进度 `已带 0 / 17`。
- 空白创建「周末短途」：0 件物品时「开始检查」禁用；新增「证件 / 身份证」后可检查，完成弹窗显示「全部带齐」，历史可删除并回到空态。
- 首页「生活」筛选只显示出行清单卡片，点击可进入工具。
- 勾选 1 项后进度 `已带 1 / 17`；「只看未带」剩 16 行，「显示全部」恢复 17 行。
- 刷新页面后仍显示「继续检查」，进度保持 1/17。
- 编辑名称并新增「临时物品」分组与 2 件物品，保存后 6 个分组、19 件物品。
- 完成检查弹窗列出 18 件未带；确认后历史新增 1 条，当前勾选清空，详情显示上次检查摘要。
- 模板「露营」20 件：勾选 2 件后 `已带 2 / 20`，只看未带剩 18 行；刷新续检保持 2/20；重命名「冬季露营」后完成，历史记录 18 件未带。
- 导出 `packing-lists-2026-12-07.json`（2 个清单、1 条历史）；覆盖导入后提示「已导入 2 个清单」；删除「冬季露营」后列表剩 1 个清单。
- 390px：勾选行高 56px，底部完成条固定且贴底（间距 0），页面与主区均无横向溢出。
- 全流程无 `pageerror`、无 4xx/5xx 请求（除浏览器既有 favicon 外未发现业务错误）。

服务器版 `http://127.0.0.1:19426/tools/packing-list`：

- 新账号创建「休闲旅行」：5 个分组、16 件物品。
- 勾选 2 项后进度 `已带 2 / 16`；刷新后可继续检查；完成后历史记录为「已带 2 / 16 · 未带 14 件」。
- 第二个账号清单列表为空；直接访问第一个账号的清单地址提示「清单不存在」，账号隔离生效。
- 390px：移动顶栏正常，勾选行高 56px，底部完成条固定贴底，无横向溢出。
- 浏览器实测未发现业务报错；控制台仅保留既有 `favicon.ico` 404。

### 分享链接（2026-12-09）

- 后端新增 `0013_checklist_share.sql` 与分享接口；单元测试覆盖 token 为 32 位小写十六进制、SHA-256 哈希正确且 token 不重复，`go test ./...` 通过。
- `pnpm typecheck`、`pnpm build:local`、`pnpm build` 通过。
- 纯前端版 19421：清单详情页不出现「分享」按钮；访问 `/s/checklist/:token` 显示「需要服务器版」，无空白页或崩溃。
- 未测：服务器版生成/复制/撤销链接、未登录打开公开页、登录后复制到自己的清单；本机 19423 登录能力关闭且仍是旧后端，待新版后端启动后补测。

未覆盖：真机 iOS / Android / 微信内置浏览器的安全区、键盘与横屏表现；大数据量清单（数百项）的滚动性能。

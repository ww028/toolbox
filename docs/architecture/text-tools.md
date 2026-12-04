# 文本与编码工具箱 技术方案

## 目标

提供一个完全跑在浏览器里的日常文本工具箱，覆盖开发与文档场景中最常用的八类操作，不依赖后端、不上传任何内容。

## 范围

### 本次实现

| 分类 | 能力 |
|---|---|
| JSON / YAML | JSON 格式化（2/4 空格）、压缩、校验（含行列位置）、JSON → YAML、YAML → JSON |
| 文本对比 | 两段文本按行对比，新增/删除/未变高亮，支持忽略空白与下载 `.diff` |
| 编码转换 | Base64 编码/解码（UTF-8、URL-safe）、URL 编码/解码（组件/整串）、JWT 解码（Header/Payload、过期状态） |
| Hash | 文本或文件计算 MD5 / SHA-1 / SHA-256 / SHA-384 / SHA-512，十六进制输出 |
| 时间戳 | 当前时间戳、秒/毫秒自动识别、时间戳 ↔ 本地时间/UTC/ISO、`datetime-local` 反向转换 |
| UUID | 批量生成 UUID v4，支持大写与去连字符 |
| 正则测试 | 正则匹配、高亮、匹配数量、分组、替换预览、常用 flags、错误提示 |

### 不做

- 不做文件上传后的服务端处理；所有输入留在当前页面。
- 不做「在线代码运行」「图片 Base64 文件转换」等会显著放大体积或内存的功能。
- 不做语法树级 JSON 编辑（Monaco/CodeMirror），用原生 `textarea` + 等宽字体，保证两版都能离线使用。
- 不做历史记录持久化，刷新即清空，避免把敏感文本写进 IndexedDB。

## 路由与信息架构

- 路由：`/tools/text-tools`，懒加载。
- 页面顶部标题与说明；主体为左侧分类（JSON / 对比 / 编码 / Hash / 时间戳 / UUID / 正则），右侧工作区。
- 当前分类写入查询参数 `?tab=json`，刷新与前进后退可恢复；默认 `json`。
- 宽度小于 900px 时，左侧分类改为横向可换行的胶囊按钮，工作区上下堆叠。

## 模块划分

```
frontend/src/tools/text-tools/
├── index.tsx            页面壳、分类切换、查询参数
├── style.css            本工具样式
├── components/
│   ├── JsonTool.tsx     JSON / YAML
│   ├── DiffTool.tsx     文本对比
│   ├── EncodeTool.tsx   Base64 / URL / JWT
│   ├── HashTool.tsx     文本与文件 Hash
│   ├── TimestampTool.tsx
│   ├── UuidTool.tsx
│   └── RegexTool.tsx
└── utils/
    ├── base64.ts        UTF-8 安全的 Base64
    ├── hash.ts          Web Crypto + MD5
    └── highlight.ts     正则匹配区间
```

通用能力放到 `frontend/src/lib/`：

- `download.ts`：`downloadBlob` / `downloadText`，其他工具复用。
- `clipboard.ts`：`copyText`，`navigator.clipboard` 失败时回退到临时 textarea。

## 依赖选型

| 依赖 | 用途 | 说明 |
|---|---|---|
| `yaml` | YAML 解析/序列化 | 安全解析，不执行标签；体积可控 |
| `diff` | 行级文本对比 | Mozilla 维护的 jsdiff，按行输出稳定 |
| `spark-md5` | MD5 | Web Crypto 不提供 MD5；仅文本与小文件使用 |

Hash 的 SHA 系列使用浏览器原生 `crypto.subtle`，不引入额外库；UUID 使用 `crypto.randomUUID()`。

## 交互细则

### 通用

- 每个工具采用「输入区 + 操作条 + 输出区」结构。
- 复制成功后在按钮上显示 1.5 秒「已复制」，不弹 Toast。
- 出错时在操作条下方显示一行红色说明；输入为空时禁用主要操作。
- 输入长度上限 5 MB 字符量，超出提示「内容过长，请分段处理」，避免主线程卡死。

### JSON / YAML

- 格式化与压缩作用于 JSON；解析失败显示 `第 N 行第 M 列` 与原始错误消息。
- JSON → YAML 使用 `yaml.stringify`；YAML → JSON 使用 `yaml.parse` 后 `JSON.stringify(…, 2)`。
- 输出区只读，提供复制与下载（`.json` / `.yaml`）。
- 默认缩进 2 空格，可切换 4 空格；切换后若已有输出则重新格式化。

### 文本对比

- 使用 `diffLines`，忽略空白选项映射为 `ignoreWhitespace`。
- 统一视图：每行带旧/新行号，新增行绿色底、删除行红色底、未变行默认色。
- 超过 5000 行时提示并只对比前 5000 行，避免浏览器卡顿。
- 下载内容为 unified diff 文本（`--- 原文` / `+++ 新文` / hunk）。

### 编码转换

- Base64 输入按 UTF-8 编解码，支持中文与 emoji；URL-safe 时把 `+/` 换成 `-_` 并去掉 `=`。
- URL 模式提供「组件」与「整串」两种；解码失败保留原输入并提示。
- JWT 只做 Base64URL 解码与 JSON 格式化，明确标注「仅解码，不校验签名」；显示 `exp` / `iat` / `nbf` 的可读时间，`exp` 已过则红色提示。

### Hash

- 文本输入实时计算（300ms 防抖）；文件输入读取 `ArrayBuffer` 后计算，超过 200 MB 提示。
- 同一时间只计算选中的算法，避免重复读文件；结果按算法列出一行，点击即复制。

### 时间戳

- 顶部显示当前秒级/毫秒级时间戳，每秒刷新。
- 输入框自动识别 10 位（秒）与 13 位（毫秒）；同时显示本地时区、`YYYY-MM-DD HH:mm:ss`、UTC、ISO 8601。
- 日期反向：`datetime-local` → 秒/毫秒时间戳，并回显同一格式的本地时间；时区说明取 `Intl.DateTimeFormat().resolvedOptions().timeZone`。

### UUID

- 数量 1–100，默认 5；支持大写、去连字符；一键复制全部或下载 `.txt`。

### 正则测试

- 输入 pattern 与 flags（`g i m s u y`），测试文本；实时高亮所有匹配。
- 非全局时只高亮第一处，并提示「加 g 可高亮全部」。
- 显示匹配数量与每组捕获；替换框存在时显示替换预览。
- 零长度匹配必须跳过，避免死循环；非法正则显示原生错误消息。

## 安全与隐私

- 所有处理只发生在当前页面，不发请求、不写持久化存储。
- 对比与正则高亮使用 React 文本节点渲染，禁止 `dangerouslySetInnerHTML`。
- JWT 解码结果只读展示，不提供「验证签名」误导性入口。

## 验收标准

1. 八个分类均可切换，`?tab=` 可恢复；窄屏为上下布局且无横向滚动。
2. JSON 合法/非法输入分别得到格式化结果与行列错误；JSON ↔ YAML 往返可用。
3. 文本对比能正确标出新增、删除与未变行；忽略空白生效；可下载 `.diff`。
4. Base64 中文与 emoji 往返一致；URL 组件/整串往返一致；JWT 示例可解出 Header/Payload 与过期状态。
5. `abc` 的 MD5 / SHA-256 结果与公开测试向量一致；文件 Hash 可用。
6. 时间戳 10 位/13 位识别正确；日期与时间戳互转正确。
7. UUID 数量、大小写、连字符选项生效。
8. 正则匹配高亮、数量、分组与替换预览正确；非法正则不崩溃。
9. 深浅色主题下可读；无控制台报错；本地版与服务器版均可用。

## 方案评审记录

自评按以下维度检查，结论与修订如下：

| 检查项 | 结论 |
|---|---|
| 范围是否越界 | 初版包含「文件 Base64」与「JSON 树形编辑」，会显著放大内存与依赖；已移出本次范围，仅保留文本 Base64。 |
| 是否依赖后端 | 不依赖；全部为浏览器 API 与本地库，符合双版共用原则。 |
| 体积风险 | `yaml`、`diff`、`spark-md5` 均为小库；页面懒加载，不进首页首包。PDF/表格等大库不在本项。 |
| 边界覆盖 | 已补充空输入、超长文本、非法 JSON/YAML/JWT、零长度正则、剪贴板失败、文件过大等边界。 |
| 验收可执行 | 八类能力均有可手工复现的输入与预期，Hash 使用公开向量。 |
| 交互一致性 | 复用站点设计令牌；分类切换用查询参数；不新增全局 Toast。 |

评审结论：通过，按本方案实施。

## 实施进度

- [x] 依赖与通用工具
- [x] 页面壳与分类导航
- [x] JSON / YAML
- [x] 文本对比
- [x] 编码转换
- [x] Hash
- [x] 时间戳
- [x] UUID
- [x] 正则测试
- [x] 构建与浏览器实测

## 验收记录（2026-12-03）

构建：`pnpm typecheck`、`pnpm build:local`、`pnpm build` 均通过。

本地版 `http://127.0.0.1:19421/#/tools/text-tools`（视口 891×771）：

- JSON 格式化输出正确；非法 JSON 显示 `第 4 行第 1 列`；JSON ↔ YAML 往返正确。
- 文本对比能标出新增/删除行；勾选「忽略空白」后 `a  b` 与 `a b` 判为相同；下载按钮在产生 diff 后可用。
- Base64 中文与 emoji 往返一致；URL-safe 去掉 `=`；URL 组件编码/解码往返一致。
- JWT 示例可解出 Header/Payload，过期令牌显示「已过期」与本地时间。
- `abc` 的 MD5 `900150983cd24fb0d6963f7d28e17f72`、SHA-256 `ba7816bf…15ad` 与公开向量一致；上传 `abc.txt` 得到同一 MD5。
- 10 位/13 位时间戳均识别为 `2025-01-01 08:00:00`（Asia/Shanghai）；日期反向转换得到 `1735689600`。
- UUID 数量、大写、去连字符选项生效。
- 正则匹配高亮、替换预览、非法表达式错误提示均正常。
- 控制台只有 React Router 既有的 `HydrateFallback` 警告，无报错；无新增网络请求。

服务器版 `http://127.0.0.1:19426/tools/text-tools`：页面可打开，JSON 格式化验证通过。

窄屏 891px 下分类导航为横向、工作区单列，`document.documentElement.scrollWidth` 等于视口宽度，无横向滚动。


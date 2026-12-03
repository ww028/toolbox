# PDF 工具箱 技术方案

## 目标

补齐文档主线里缺失的 PDF 处理能力：合并、拆分/提取、页面整理、图片转 PDF、PDF 转图片。所有处理在浏览器内完成，文件不上传服务器，不做长期书架。

## 范围

### 本次实现

| 模式 | 能力 |
|---|---|
| 合并 | 多份 PDF 排序后合并为一份，显示文件名、页数、体积 |
| 拆分/提取 | 单份 PDF 按 `1-3,5` 范围提取为一页或多页；按页拆分为多个 PDF 并打包 ZIP |
| 页面整理 | 缩略图预览，选中页面后左移/右移/删除/旋转 90°，应用后下载 |
| 图片转 PDF | 多张 JPEG/PNG/WebP 排序，A4 纵向/横向/跟随图片，页边距，生成 PDF |
| PDF 转图片 | 单份 PDF 逐页导出 PNG/JPEG，支持 1x/2x/3x 清晰度，单页下载或 ZIP |

### 不做

- 不做 PDF 长期图库/书架：大文件不适合塞进 IndexedDB，也不适合继续走 MySQL `LONGBLOB`。
- 不做「无损压缩」：浏览器内只能栅格化重导出，有损且丢失文本层，不承诺。
- 不支持加密/带密码的 PDF：检测到后明确提示，不尝试破解。
- 不做 PDF 文本编辑、OCR、签名、表单填写。

## 技术选型

| 库 | 用途 | 说明 |
|---|---|---|
| `pdf-lib` | 合并、复制页、旋转、生成 PDF、嵌入图片 | 纯 JS，写操作稳定 |
| `pdfjs-dist` | 渲染缩略图、PDF 转图片、读取页数 | 固定 `4.10.38`；v6 在实测浏览器里依赖未实现的 `Map.prototype.getOrInsertComputed`，会直接导出失败 |
| `fflate` | 拆分/导图打包 ZIP | 项目已有依赖 |

PDF 页面只在进入 `/tools/pdf-tools` 时加载；`pdfjs-dist` 与 `pdf-lib` 都随路由分包，不进首页首包。

## 模块划分

```
frontend/src/tools/pdf-tools/
├── index.tsx                 页面壳与模式切换
├── style.css
├── components/
│   ├── PdfDrop.tsx           单文件/多文件拖拽与选择
│   ├── PdfPageCanvas.tsx     用 pdfjs 渲染单页缩略图
│   ├── PdfPageGrid.tsx       缩略图网格、选中态、旋转标记
│   ├── MergePanel.tsx
│   ├── SplitPanel.tsx
│   ├── OrganizePanel.tsx
│   ├── ImagesToPdfPanel.tsx
│   └── PdfToImagesPanel.tsx
└── utils/
    ├── pdfjs.ts              worker 配置、打开文档、渲染页面
    ├── pdf.ts                pdf-lib 合并/提取/整理/图片转 PDF
    └── helpers.ts            页范围解析、体积格式化、ZIP、文件读取
```

## 关键实现

### pdfjs Worker

```ts
import * as pdfjsLib from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl
```

Vite 会把 worker 作为独立资源输出，纯前端版同样可用，不依赖 CDN。

### 字节缓冲区别名

`pdfjs.getDocument({ data })` 会把 `Uint8Array` 转移给 Worker，原 buffer 可能被 detach。因此：

- 同一份文件需要同时给 pdfjs 与 pdf-lib 时，各自传入独立副本。
- pdfjs 使用 `new Uint8Array(buffer.slice(0))`；pdf-lib 使用原始 `ArrayBuffer`。
- 组件卸载或换文件时调用 `document.destroy()`，避免 Worker 内存堆积。

### 页范围解析

- 支持 `1-3,5`、`1,2,3`、中文逗号与空格。
- 自动去重并按输入顺序返回；越界、空段、倒序范围给出具体错误。
- 拆分模式只接受单份 PDF；页数上限提示 200 页。

### 页面整理

- 维护 `{ pageNumber, rotation }[]`，缩略图来自原 PDF；旋转只改变输出，不改原图。
- 多选后左移/右移按整组移动；删除后若为空则禁用生成。
- 生成时用 pdf-lib 创建新文档，按当前顺序 `copyPages`，旋转累加原页面 rotation 后再 `setRotation`。

### 图片转 PDF

- JPEG 直接 `embedJpg`，PNG 直接 `embedPng`；WebP 先经 Canvas 转 PNG。
- 页面尺寸：
  - `fit`：跟随图片比例，最长边不超过 A4 长边，居中。
  - A4 纵向/横向：595.28 × 841.89 pt，按页边距留白后等比缩放居中。
- 透明图片铺白底；不拉伸图片。

### PDF 转图片

- 逐页串行渲染，避免同时开大量 Canvas。
- 清晰度 1x/2x/3x；单页像素超过 40MP 时自动降级并提示。
- 默认白底；JPEG 质量 0.92。生成完成后可单页下载或全部打包 ZIP。
- 页数超过 100 页时提示耗时与内存风险，仍允许继续。

## 错误与边界

| 场景 | 处理 |
|---|---|
| 加密 PDF | 捕获 `PasswordException` / pdf-lib 加密错误，提示「暂不支持加密 PDF」 |
| 文件损坏 | 提示「无法解析 PDF，请确认文件完整」 |
| 超大文件 | 超过 50 MB 提示内存风险；仍允许用户继续 |
| 空页范围 | 提取按钮禁用并给出格式示例 |
| 页面全删 | 生成按钮禁用，提示至少保留一页 |
| 图片解码失败 | 标记该文件失败，不影响其他图片 |
| 下载被拦截 | 使用一次性 `<a download>`，不打开新窗口 |

## 验收标准

1. 五种模式可切换，页面在本地版与服务器版均可打开。
2. 3 页测试 PDF：合并两份后页数为 6；提取 `1-2` 得到 2 页；按页拆分得到 3 个 PDF 的 ZIP。
3. 页面整理：调换两页顺序、旋转 90°、删除一页后输出页数与方向正确。
4. 图片转 PDF：两张图片生成两页 PDF，A4 与跟随图片两种尺寸可用，不拉伸。
5. PDF 转图片：导出 PNG/JPEG，页数与文件名正确，可打包 ZIP。
6. 加密/损坏 PDF 有明确错误提示，不出现未捕获异常。
7. 控制台无报错；处理过程有「处理中」状态；大文件提示可见。
8. 窄屏 891px 下缩略图网格自适应，无横向滚动。

## 方案评审记录

| 检查项 | 结论与修订 |
|---|---|
| 是否越界 | 初版考虑过「PDF 书架」，但大文件不适合现有 IndexedDB/MySQL BLOB 模式，已移出范围。 |
| 依赖体积 | pdfjs + pdf-lib 只进 PDF 路由分包；首页与文本工具不受影响。 |
| Worker 路径 | 使用 Vite `?url` 导入 worker，避免纯前端版相对路径失效；方案中已明确。 |
| 内存 | 明确 buffer 副本、串行渲染、destroy、页数与体积上限提示。 |
| 旋转语义 | 明确「原页 rotation + 本次旋转」累加，避免旋转两次后角度被覆盖。 |
| 图片比例 | 明确 A4/跟随图片都等比缩放居中，不拉伸；透明图铺白底。 |
| 验收可执行 | 使用脚本生成 3 页测试 PDF 与多张图片，逐模式复现。 |
| 依赖版本 | 初版安装 pdfjs-dist 6.5 后导出报 `getOrInsertComputed is not a function`；已回退到 4.10.38 并复测通过，方案中固定版本。 |

评审结论：通过，按本方案实施。

## 实施进度

- [x] 依赖、worker 与通用工具
- [x] 页面壳与模式切换
- [x] 合并
- [x] 拆分/提取
- [x] 页面整理
- [x] 图片转 PDF
- [x] PDF 转图片
- [x] 构建与浏览器实测

## 验收记录（2026-12-03）

构建：`pnpm typecheck`、`pnpm build:local`、`pnpm build` 均通过；产物包含 `pdf.worker.min-*.mjs`。

测试素材：脚本生成的 `/tmp/pdf-a.pdf`（3 页）、`/tmp/pdf-b.pdf`（2 页）、加密版 `/tmp/pdf-encrypted.pdf`、`docs/assets/reader.png` 与转换出的 `/tmp/test-image.jpg`。

本地版 `http://127.0.0.1:19421/#/tools/pdf-tools`：

- 合并：两份 PDF 显示 3 页 + 2 页，合并提示「共 5 页」。
- 拆分：`1-5` 提示「页码需在 1-3 之间」；`1-2` 提示「已提取 2 页」；按页拆分提示「已拆分为 3 个 PDF」。
- 页面整理：3 张缩略图成功渲染（canvas 300×424）；选中第 1 页右移后顺序变为 2/1/3；旋转后缩略图带 `↻90°` 标记；多选删除后生成 1 页 PDF。
- 图片转 PDF：两张图片按 A4 纵向生成 2 页；切换「跟随图片」后页边距按钮禁用，再次生成 2 页。
- PDF 转图片：PNG 导出 3 张 `page-001.png`～`page-003.png`（1190×1684）；切换 JPEG 后文件名为 `.jpeg`；打包 ZIP 提示成功。
- 加密 PDF：提示「该 PDF 已加密，暂不支持加密 PDF」。
- 窄屏 891px 下左侧分类为横向、缩略图网格自适应。

服务器版 `http://127.0.0.1:19426/tools/pdf-tools`：页面可打开，3 页缩略图成功渲染，控制台只有既有的 `HydrateFallback` 警告。

已知限制：当前浏览器环境点击下载后未在下载目录落盘，只能核对页面生成提示与页数状态；PDF 压缩、加密 PDF、真实大文件（>50MB）未作为通过项。


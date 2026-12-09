# 电子书阅读器增强 技术方案

## 目标

在现有 EPUB 阅读与书签/标记能力上补两项：

1. 把当前书的书签、划线、批注导出为 Markdown，方便整理到笔记软件或发给别人。
2. 在书架里把 TXT / Markdown 转成 EPUB，直接加入书架并下载。

## 范围

### 本次实现

| 能力 | 说明 |
|---|---|
| 导出笔记 | 书名、作者、导出时间；标记按时间排序，含原文引用、批注、颜色、进度；书签单独成节；下载 `.md` |
| TXT / MD 转 EPUB | 选择文件、识别章节、填写书名/作者、生成标准 EPUB 3（mimetype、container、OPF、nav、章节 XHTML、样式），下载并加入书架 |

### 不做

- 不做 EPUB 编辑/合并/拆分。
- 不做封面选择与图片嵌入；生成的 EPUB 没有封面，阅读器显示书名回退封面。
- 不做复杂 Markdown 排版：MD 输入通过 `remark` 转 HTML，支持标题/段落/列表/表格等 GFM 基础结构，不处理自定义组件。
- 不做独立的云同步服务；服务器版生成的书籍也先落在当前浏览器，由用户在书架上手动「上传到服务器」，纯前端版始终只存在当前浏览器。

## 技术实现

### 导出笔记

- 在「标记」面板头部增加「导出笔记」按钮；无标记且无书签时禁用。
- 复用 Reader 内已有的 `bookmarks`、`annotations`、`percentText`、`time`。
- Markdown 结构：

```md
# 书名 · 笔记

作者：…
导出时间：…

## 标记

> 原文

批注：…

- 颜色：黄色 · 进度：12.34% · 12-03 10:00

## 书签

- 已读 12.34% · 12-03 10:00
```

- 文件名 `书名-笔记.md`，使用 `safeFilename` 去掉非法字符。

### TXT / MD 转 EPUB

- 新增 `frontend/src/tools/ebook-reader/epub.ts`：
  - TXT：按 `第X章/回/节/卷/部/篇`、`Chapter N` 等行切章；无匹配时整本一章「正文」。
  - MD：按 1–2 级标题切章；无标题时一章「正文」；每章用 `remark-parse + remark-gfm + remark-rehype + rehype-stringify` 转 HTML。
  - 每章 XHTML 加 `<h1>` 标题与共享 `style.css`（正文首行缩进 2em、1.75 行高）。
  - EPUB 3 结构：`mimetype`（level 0 存储）、`META-INF/container.xml`、`OEBPS/content.opf`、`OEBPS/nav.xhtml`、章节 XHTML。
  - `dc:identifier` 用随机 UUID；`dcterms:modified` 用当前 UTC 时间。
- 书架头部增加「制作 EPUB」按钮，打开弹窗：
  - 选择 `.txt` / `.md`，自动填书名（去扩展名）、识别章节并显示数量。
  - 书名/作者可改；生成后下载 `.epub` 并调用 `addBook` 加入书架。
- 章节数上限 500，超出只取前 500 章并提示。

## 验收标准

1. 有标记/书签的书可导出 `.md`，内容包含书名、原文、批注、颜色、进度与书签；无标记时按钮禁用。
2. 导入 TXT（含「第一章」等标题）能识别多章；无章节标题时生成 1 章。
3. 导入 Markdown（含 `#`/`##`）能按标题切章，列表/表格结构保留。
4. 生成的 EPUB 可被本阅读器重新导入并正常显示目录与正文。
5. 书名/作者写入 OPF；下载文件名正确；加入书架后出现在列表中。
6. 本地版与服务器版均可用；控制台无新增报错。

## 方案评审记录

| 检查项 | 结论与修订 |
|---|---|
| EPUB 规范 | `mimetype` 必须为第一个条目且不压缩；使用 fflate 的逐文件 `level: 0` 配置。 |
| 章节识别 | 初版只按空行分段；已改为 TXT 标题正则 + MD 标题切章，避免整本一章。 |
| Markdown 转换 | 直接手写正则会把列表/表格弄乱；复用现有 `remark` 管线转 HTML。 |
| 封面 | 首期不生成封面，避免引入图片处理；阅读器已有书名回退封面。 |
| 加入书架 | 生成后同时下载并加入书架，用户可在书架删除，减少二次操作。 |
| 体积 | EPUB 生成逻辑只在弹窗中动态加载，不增加书架首屏负担。 |

评审结论：通过，按本方案实施。

## 实施进度

- [x] 导出笔记
- [x] TXT / MD 转 EPUB
- [x] 构建与浏览器实测

## 验收记录（2026-12-03）

构建：`pnpm typecheck`、`pnpm build:local`、`pnpm build` 均通过。

本地版 `http://127.0.0.1:19421/#/tools/ebook-reader`：

- TXT 制作：`ebook-test.txt` 识别「第一章 起点」「第二章 转折」2 章，生成后书架出现 `ebook-test`，打开后目录为 2 章。
- Markdown 制作：`ebook-test.md` 识别 3 章；生成 `markdown-test` 后，第一章保留加粗与列表，切到「第一节」后表格仍为 `<table>`。
- EPUB 结构：从 IndexedDB 读取生成的 `markdown-test`，ZIP 条目顺序为 `mimetype`（method 0）、`META-INF/container.xml`、`OEBPS/content.opf`、`OEBPS/nav.xhtml`、`style.css`、3 个章节；OPF manifest 5 项、spine 3 项、nav 含章节链接。
- 导出笔记：打开生成的书籍并添加 1 个书签后，「导出笔记」按钮由禁用变为可用，点击后无报错（浏览器未落盘 `.md`，未解包核对内容）。
- 修复：小体积 EPUB 在 `inspect` 中 `book.ready` 后立即 `destroy` 会触发 epub.js 的 `replaceCss` 空引用；已在 `book.ready` 后等待 `book.opened`，重新生成书籍后控制台无该错误。

服务器版 `http://127.0.0.1:19426/tools/ebook-reader`：页面出现「制作 EPUB」，用同一 TXT 生成 `server-epub-test` 并加入书架，控制台无报错。

未作为通过项：仅有书签、没有划线的笔记导出内容、真实大文件 TXT/MD（>1MB）、封面生成。


# Office 转换 技术方案

## 目标

在服务器版新增「Office 转换」：把 Word / PPT 转成 PDF，把带文本层的 PDF 转成 Word，并保证失败可解释、临时文件不残留、并发不互相污染。

## 范围

| 输入 | 输出 | 说明 |
|---|---|---|
| `.doc` / `.docx` | PDF | LibreOffice 无头转换，保留分页、表格、图片与可搜索文字 |
| `.ppt` / `.pptx` | PDF | 同上；动画、视频与缺失字体会降级 |
| `.pdf`（有文本层） | `.docx` | pdf2docx 重建段落/表格；复杂分栏、浮动对象、公式可能需人工调整 |

### 不做

- 不做 PDF → PPT、Word ↔ PPT：没有可靠的语义映射，只能做图片版或大纲版，不作为格式转换承诺。
- 不支持扫描件 PDF → Word；检测不到文本层时直接返回「扫描件需 OCR」，不生成乱码 Word。
- 不做 Office 互转、PDF 编辑、OCR、批量转换、压缩与加密解密。
- 纯前端版不提供：浏览器内没有可靠的 Office 排版引擎，入口显示「需要服务器版」。

## 为什么不能六个方向都承诺稳定

- Office → PDF 是「固定版式渲染」，LibreOffice 与 Office 的排版引擎接近，常见文档可控。
- PDF → Office 是「固定版式 → 可编辑流」的逆向问题，段落、分栏、浮动对象没有唯一答案；只能保证文本与基础结构可用。
- Word ↔ PPT 是「文档流 ↔ 幻灯片」的跨模型转换，任何工具都无法无损；强行提供会制造「转换成功但内容错位」的投诉。

## 架构

```
浏览器（服务器版）
  └─ POST /api/v1/convert  multipart(file,target)
       └─ Go 后端：登录校验、大小/类型校验、超时、错误映射
            └─ POST 127.0.0.1:18771/convert  裸文件字节 + X-Filename/X-Target
                 └─ office-worker（Python，单机私有）
                      ├─ LibreOffice headless → PDF
                      └─ pdf2docx / 文本回退 → DOCX
```

- 推理与转换进程只监听本机，不暴露公网；Go 通过 `OFFICE_WORKER_URL` 访问。
- Worker 单进程串行执行转换，避免 LibreOffice 并发锁与内存峰值；请求在 Worker 内排队。
- Worker 每次转换使用独立临时目录与独立 LibreOffice 用户配置目录，结束即删除。

## Worker 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/ready` | 返回 `{ready, soffice, pdf2docx}`；LibreOffice 不可用时 `ready=false` |
| POST | `/convert` | Header `X-Filename`（RFC 5987 或百分号编码）、`X-Target: pdf\|docx`；Body 为文件原始字节；成功返回文件字节，失败返回 JSON 错误 |

- 单文件上限由 Go 的 `CONVERT_MAX_MB`（默认 50）控制，Worker 再校验一次。
- 单任务超时 120 秒；超时杀掉整个 LibreOffice 进程组并返回 504。
- 输出为空、输出不是合法 PDF/DOCX、源文件加密或损坏时返回 422，不返回半成品。
- Worker 不记录文件名与文件内容到日志，只记录任务 ID、耗时、结果码。

## Go 接口

`POST /api/v1/convert`（需登录）

- multipart 字段：`file`、`target`（`pdf` / `docx`）。
- 目标与源类型必须匹配：Word/PPT → `pdf`，PDF → `docx`；否则 400。
- 大小上限 `CONVERT_MAX_MB`，默认 50；超限 413。
- `OFFICE_WORKER_URL` 未配置或 Worker 未就绪时返回 503 `convert_unavailable`。
- 成功返回二进制，`Content-Disposition: attachment`，输出文件名默认为 `<原名去扩展名>.<目标扩展名>`。
- 失败统一 `{"error":{"code":"...","message":"..."}}`，前端直接展示中文 message。

错误码：

| 状态 | code | 场景 |
|---|---|---|
| 400 | `invalid_target` | 源类型与目标不匹配 |
| 400 | `invalid_file` | 空文件或扩展名不支持 |
| 413 | `file_too_large` | 超过 `CONVERT_MAX_MB` |
| 422 | `scanned_pdf` | PDF 没有可提取文本层 |
| 422 | `encrypted_file` | 文件加密或损坏 |
| 422 | `convert_failed` | LibreOffice / pdf2docx 失败 |
| 503 | `convert_unavailable` | Worker 未配置或未就绪 |
| 504 | `convert_timeout` | 超过 120 秒 |

## 稳定性设计

1. **固定版本**：LibreOffice 与 pdf2docx 在部署文档中固定大版本；升级前跑样本回归。
2. **字体**：Linux 安装 `fonts-noto-cjk`；缺少中文字体是 PDF 版式跑偏的首要原因。Worker `/ready` 在有 `fc-list` 时报告中文字体是否可用。
3. **隔离**：每次任务独立临时目录与 `-env:UserInstallation=file:///...`，结束后删除；不允许读取任务目录外的文件。
4. **超时与清理**：120 秒超时，杀进程组；无论成功失败都在 `finally` 清空临时目录。
5. **输入校验**：扩展名 + 文件头双重校验；docx/pptx 必须是 ZIP 容器（加密 OOXML 是 OLE 复合文档，直接判定加密）；PDF 用 PyMuPDF 检查 `needs_pass` 与文本层。
6. **安全**：Worker 以低权限用户运行，仅监听 127.0.0.1；LibreOffice 使用 `--headless --norestore --nolockcheck --nodefault`，不执行宏；Go 侧只接受登录用户。
7. **可观测**：每次转换记录任务 ID、输入类型、字节数、耗时、错误码；不记录文件名与内容。
8. **回归样本**：中文合同（表格+图片）、简历（分栏）、PPT（图表+中文字体）、文本型 PDF；升级依赖后逐项对比页数与关键文字。

## 前端

- 路由 `/tools/office-convert`，注册表分类「文件」，`requiresServer: true`。
- 上传后自动识别方向：`.doc/.docx/.ppt/.pptx → PDF`，`.pdf → Word`；其他类型直接提示。
- 转换中显示上传进度与「正在转换，复杂文档可能需要几十秒」，禁止重复提交。
- 成功后显示输出文件名、大小与下载按钮；失败显示服务端中文原因。
- 纯前端版显示「需要服务器版」，不渲染上传控件。

## 部署

```bash
# macOS 开发
brew install --cask libreoffice
python3 -m venv ~/.local/share/toolbox-office/venv
~/.local/share/toolbox-office/venv/bin/pip install -r office-worker/requirements.txt
~/.local/share/toolbox-office/venv/bin/python office-worker/worker.py --port 18771

# Linux 生产
sudo apt install libreoffice-writer libreoffice-impress fonts-noto-cjk
```

- Linux 装完 `fonts-noto-cjk` 后 `curl 127.0.0.1:18771/ready` 应为 `"cjk": true`。
- macOS 若 `cjk=false`，把 `NotoSansCJKsc-Regular.otf` / `-Bold.otf` 放进 `LibreOffice.app/Contents/Resources/fonts/truetype/`（本机验证采用此方式），或安装到系统字体目录。
- `cjk=false` 时中文文档会返回 503 `cjk_font_missing`，不会输出文字可复制但肉眼空白的中文 PDF。

Go 后端环境变量：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `OFFICE_WORKER_URL` | 空 | 如 `http://127.0.0.1:18771`；为空时接口返回 503 |
| `CONVERT_MAX_MB` | `50` | 单文件上限 |

Nginx：`/api/` 已有 256m 上限；转换接口建议 `proxy_read_timeout 300s`。

## 验收标准

1. 含中文、表格、图片的 DOCX 转 PDF：页数一致、文字可搜索、表格不溢出、图片不丢失。
2. 含中文与图表的 PPTX 转 PDF：页数与幻灯片数一致，中文不出现方框。
3. 文本型 PDF 转 DOCX：能被 Word/WPS 打开，段落与表格可编辑，关键文字不丢。
4. 扫描件 PDF 返回 422 `scanned_pdf`，不产生输出文件。
5. 加密/损坏文件返回 422，错误信息可理解。
6. 超过 `CONVERT_MAX_MB` 返回 413。
7. 连续提交 3 个任务串行完成，临时目录无残留；转换中重复点击不会产生并发任务。
8. 纯前端版显示「需要服务器版」，不发起网络请求。
9. `go test ./...`、两版前端构建通过，浏览器实测无新增控制台报错。

## 方案评审记录

| 检查项 | 结论与修订 |
|---|---|
| 是否六向全做 | 否。PDF→PPT 与 Word↔PPT 只能降级为图片/大纲，和「稳定可靠」冲突，首期不做。 |
| 为什么不用 OnlyOffice | 转换保真度更高，但需要独立容器服务与更高资源，和当前 Go 单二进制 + 外置 Worker 的部署方式冲突；作为后续升级选项保留。 |
| 为什么不用商业 API | 省事但按量付费且文件出境；本项目自托管优先。 |
| PDF→Word 方案 | 主路径 pdf2docx；失败时回退为 PyMuPDF 提取文本 + python-docx 重建段落，至少保证可打开的文本 Word，并在响应头标注 `X-Convert-Fallback: text`。 |
| 扫描件 | 先检测文本层，低于阈值直接拒绝，不生成乱码。 |
| 并发 | Worker 串行，Go 侧超时 180 秒；避免 LibreOffice 并发锁与内存峰值。 |
| 安全 | Worker 仅本机监听、低权限、禁宏、独立 profile、任务目录隔离；不记录文件内容。 |

评审结论：按推荐范围实施；首期只承诺 Word/PPT→PDF 与文本型 PDF→Word。

## 中文字体保护

LibreOffice 在找不到中文字体时可能把中文交给西文字体，PDF 里文字仍可复制但页面显示为空白。Worker 在每次 Office→PDF 后检查：如果文本含中文，但嵌入字体列表里没有 CJK 字体，直接返回 503 `cjk_font_missing`，不把空白 PDF 交给用户。`/ready` 同时返回 `cjk` 字段供部署检查。

- Linux 安装 `fonts-noto-cjk` 后，`/ready` 应为 `"cjk": true`。
- macOS 需让 LibreOffice 能找到 Noto Sans CJK；本机验证时放在 `LibreOffice.app/Contents/Resources/fonts/truetype/` 下可被识别。

## 实测记录（2026-12-04）

环境：LibreOffice 26.8.3.1、pdf2docx 0.5.8、PyMuPDF 1.24.14、Python 3.9；服务器版 `19426` → Go `19423` → Worker `18771`。

| 验收项 | 结果 | 证据 |
|---|---|---|
| DOCX → PDF | 通过 | 2 页；标题、中文正文、表格、图片保留；PDF 嵌入 NotoSansCJKsc，中文正常显示、可搜索 |
| PPTX → PDF | 通过 | 3 页，与幻灯片数一致；中文标题与表格文字正常显示 |
| 旧版 DOC / PPT → PDF | 通过 | 用 LibreOffice 生成 `.doc` / `.ppt` 后转换，分别 2 页 / 3 页，中文正常 |
| 文本型 PDF → DOCX | 通过 | 81 KB DOCX；段落、表格、关键文字保留；用 LibreOffice 再转 PDF 可正常打开（2 页） |
| 扫描件 PDF | 通过 | 返回 422 `scanned_pdf`，不生成输出 |
| 加密 PDF / 损坏 DOCX | 通过 | 分别返回 422 `encrypted_file`、400 `invalid_file` |
| 超过 50 MB | 通过 | Go 接口返回 413 `file_too_large`，未调用 Worker |
| 并发 | 通过 | 3 个 DOCX 同时提交全部 200，Worker 串行处理，任务目录无残留 |
| 缺中文字体保护 | 通过 | 临时移走 Noto 字体后，中文 DOCX 返回 503 `cjk_font_missing`；恢复字体后 200 |
| 浏览器：DOCX → PDF | 通过 | 服务器版页面选择文件后显示 Word → PDF，转换完成并可下载，结果 65 KB |
| 浏览器：PDF → Word | 通过 | 显示 PDF → Word (.docx)，转换完成并可下载；无回退提示 |
| 浏览器：扫描件 | 通过 | 页面显示「可能是扫描件，请先做 OCR」，不出现结果卡 |
| 浏览器：不支持类型 | 通过 | 选择 `.txt` 提示仅支持 Word / PPT / PDF，转换按钮保持禁用 |
| 纯前端版 | 通过 | 显示「需要服务器版」，页面无文件输入、不发请求；首页显示仅服务器版徽标 |
| 构建与控制台 | 通过 | `go test ./...`、两版前端构建通过；页面仅既有 React Router 警告 |

已知限制：

- PDF → Word 是版面重建，标题/正文可能被并入表格，复杂分栏、浮动对象与公式需人工调整；扫描件不支持。
- PPT 动画、视频与缺失字体会降级为静态 PDF。
- 尚未实测接近 50 MB 的超大文档、真实慢速网络与 Windows / WPS 客户端打开效果；PDF→Word 的表格单元格文本在个别版式下可能识别偏差。

## 实施进度

- [x] office-worker 与依赖
- [x] Go 转换接口与错误映射
- [x] 前端页面与注册路由
- [x] 样本、接口与浏览器实测
- [x] 文档、构建与提交

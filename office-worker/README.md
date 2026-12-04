# 自托管 Office 转换 Worker

只给服务器版使用：Word / PPT → PDF，带文本层的 PDF → Word。Worker 只监听 `127.0.0.1`，由 Go 后端通过 `OFFICE_WORKER_URL` 访问。

## 支持范围

| 输入 | 输出 | 说明 |
|---|---|---|
| `.doc` / `.docx` / `.ppt` / `.pptx` | PDF | LibreOffice 无头转换 |
| `.pdf`（有文字层） | `.docx` | pdf2docx 重建；失败时回退为文本段落重建 |

不支持：扫描件 PDF（需 OCR）、PDF → PPT、Word ↔ PPT、批量与加密文件。

## 安装

```bash
# macOS
brew install --cask libreoffice

# Linux
sudo apt install libreoffice-writer libreoffice-impress fonts-noto-cjk

# Python 依赖（建议放在仓库外的 venv）
python3 -m venv ~/.local/share/toolbox-office/venv
~/.local/share/toolbox-office/venv/bin/pip install -r office-worker/requirements.txt
```

中文文档必须让 LibreOffice 找到 CJK 字体。Linux 安装 `fonts-noto-cjk` 即可；macOS 若 `/ready` 返回 `"cjk": false`，把 `NotoSansCJKsc-Regular.otf` / `-Bold.otf` 放进 `LibreOffice.app/Contents/Resources/fonts/truetype/`，或安装到系统字体目录。

## 启动

```bash
~/.local/share/toolbox-office/venv/bin/python office-worker/worker.py \
  --port 18771 \
  --work-dir /tmp/toolbox-office-jobs \
  --max-mb 50
```

如果 `soffice` 不在 `PATH` 或 `/Applications/LibreOffice.app`，用 `--soffice /path/to/soffice` 指定。

```bash
curl http://127.0.0.1:18771/ready
# {"ready": true, "soffice": "...", "pdf2docx": true, "cjk": true}
```

Go 后端设置：

```bash
OFFICE_WORKER_URL=http://127.0.0.1:18771
CONVERT_MAX_MB=50
```

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/ready` | LibreOffice、pdf2docx、中文字体检查 |
| POST | `/convert` | Header `X-Filename`（百分号编码）、`X-Target: pdf\|docx`；Body 为原始文件字节 |

成功直接返回文件字节；失败返回 `{"error":{"code":"...","message":"..."}}`。

## 稳定性

- Worker 串行执行，单任务 120 秒超时并杀掉整个进程组。
- 每次任务独立临时目录与 LibreOffice profile，结束即删除。
- 输入做扩展名 + 文件头校验；加密 PDF / 加密 OOXML 直接拒绝。
- Office→PDF 后检查中文文本是否有对应 CJK 字体；缺字体返回 503，不输出空白中文 PDF。
- 日志只记录任务 ID、类型、字节数、耗时与错误码，不记录文件名与内容。

完整方案与验收记录见 `docs/architecture/office-convert.md`。

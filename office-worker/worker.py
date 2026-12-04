"""Private Office conversion worker.

Runs on the same host as the Go backend and listens on 127.0.0.1 only.
Supports Word/PPT -> PDF (LibreOffice) and text-layer PDF -> DOCX (pdf2docx).
Never logs filenames or file contents; every job uses an isolated temp directory.
"""
import argparse
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import uuid
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

DEFAULT_MAX_MB = 50
DEFAULT_TIMEOUT = 120
DEFAULT_PORT = 18771
PDF_MIN_TEXT_CHARS = 20
CJK_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff]")
CJK_FONT_HINTS = (
    "cjk", "notosanssc", "sourcehan", "source han", "pingfang", "heiti", "songti",
    "yahei", "simsun", "simhei", "kaiti", "fangsong", "hiragino", "stheiti", "stsong",
    "dengxian", "ms gothic", "mincho",
)
ALLOWED_EXTS = {".doc", ".docx", ".ppt", ".pptx", ".pdf"}
TARGETS = {
    ".doc": "pdf",
    ".docx": "pdf",
    ".ppt": "pdf",
    ".pptx": "pdf",
    ".pdf": "docx",
}
MIME = {
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}

MAX_BYTES = DEFAULT_MAX_MB << 20
CONVERT_TIMEOUT = DEFAULT_TIMEOUT
SOFFICE_OVERRIDE = ""
WORK_ROOT = Path(tempfile.gettempdir()) / "toolbox-office"
CONVERT_LOCK = threading.Lock()


class ConvertError(Exception):
    def __init__(self, status, code, message):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def find_soffice():
    if SOFFICE_OVERRIDE:
        return SOFFICE_OVERRIDE if os.access(SOFFICE_OVERRIDE, os.X_OK) else ""
    candidates = [
        os.environ.get("SOFFICE_BIN", ""),
        "/Applications/LibreOffice.app/Contents/MacOS/soffice",
        "/usr/bin/soffice",
        "/usr/local/bin/soffice",
        "/opt/homebrew/bin/soffice",
        str(Path.home() / "Applications/LibreOffice.app/Contents/MacOS/soffice"),
    ]
    for item in candidates:
        if item and os.access(item, os.X_OK):
            return item
    return shutil.which("soffice") or ""


def soffice_version(soffice):
    if not soffice:
        return ""
    try:
        out = subprocess.run([soffice, "--version"], capture_output=True, text=True, timeout=20)
    except Exception:
        return ""
    return (out.stdout or out.stderr).strip().splitlines()[0] if (out.stdout or out.stderr).strip() else ""


def run_command(cmd, env=None, timeout=None):
    """Run a child in its own process group so a timeout kills LibreOffice children too."""
    timeout = timeout or CONVERT_TIMEOUT
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        env=env,
        start_new_session=True,
    )
    try:
        stdout, stderr = proc.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
        except Exception:
            proc.kill()
        proc.communicate()
        raise ConvertError(504, "convert_timeout", "转换超过 %d 秒，请拆分文档后重试" % timeout)
    return proc.returncode, stdout, stderr


def read_sample(path, size=8):
    with open(path, "rb") as f:
        return f.read(size)


def validate_input(path, ext):
    head = read_sample(path, 8)
    if not head:
        raise ConvertError(400, "invalid_file", "文件内容为空")
    if ext in (".docx", ".pptx"):
        if head.startswith(b"\xd0\xcf\x11\xe0"):
            raise ConvertError(422, "encrypted_file", "文件已加密或不是有效的 Office 文件")
        if not head.startswith(b"PK"):
            raise ConvertError(400, "invalid_file", "文件格式与扩展名不匹配")
    elif ext in (".doc", ".ppt"):
        if not head.startswith(b"\xd0\xcf\x11\xe0"):
            raise ConvertError(400, "invalid_file", "文件格式与扩展名不匹配")
    elif ext == ".pdf":
        if not head.startswith(b"%PDF"):
            raise ConvertError(400, "invalid_file", "文件不是有效的 PDF")


def pdf_info(path):
    try:
        import fitz
    except Exception as exc:
        raise ConvertError(503, "convert_unavailable", "PDF 解析组件未安装: %s" % exc)
    try:
        doc = fitz.open(path)
    except Exception:
        raise ConvertError(422, "encrypted_file", "PDF 已加密或已损坏，无法读取")
    try:
        if doc.needs_pass:
            raise ConvertError(422, "encrypted_file", "PDF 已加密，请先解密后再转换")
        if doc.page_count <= 0:
            raise ConvertError(422, "convert_failed", "PDF 没有可读取的页面")
        chars = 0
        for page in doc:
            chars += len(page.get_text("text").strip())
        return doc.page_count, chars
    finally:
        doc.close()


def ensure_cjk_fonts(path):
    """Fail loudly when a Chinese document would render as blank glyphs.

    LibreOffice may pick a Western font for CJK text when no CJK font is installed;
    the PDF still contains extractable text, so only the embedded font list reveals it.
    """
    try:
        import fitz
    except Exception:
        return
    doc = fitz.open(path)
    try:
        text = ""
        for page in doc:
            text += page.get_text("text")
            if len(text) > 20000:
                break
        if not CJK_RE.search(text):
            return
        fonts = set()
        for page in doc:
            for font in page.get_fonts(full=True):
                fonts.add(str(font[3]).lower())
        if any(hint in name for name in fonts for hint in CJK_FONT_HINTS):
            return
    finally:
        doc.close()
    raise ConvertError(
        503,
        "cjk_font_missing",
        "服务器缺少中文字体，转换结果无法正常显示中文；请安装 Noto CJK 字体后重试",
    )


def cjk_font_hint(soffice):
    """Best-effort readiness hint; conversion still guards the actual output."""
    fc_list = shutil.which("fc-list")
    if fc_list:
        try:
            out = subprocess.run([fc_list, ":lang=zh"], capture_output=True, text=True, timeout=8)
            if (out.stdout or "").strip():
                return True
        except Exception:
            pass
    if soffice:
        root = Path(soffice).resolve().parent.parent / "Resources" / "fonts" / "truetype"
        if root.is_dir():
            for item in root.iterdir():
                name = item.name.lower()
                if "cjk" in name or "sourcehan" in name:
                    return True
    return False


def convert_to_pdf(src, outdir, ext, soffice):
    if not soffice:
        raise ConvertError(503, "convert_unavailable", "服务器未安装 LibreOffice")
    profile = outdir / "profile"
    profile.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    env["HOME"] = str(profile)
    cmd = [
        soffice,
        "--headless",
        "--norestore",
        "--nolockcheck",
        "--nodefault",
        "-env:UserInstallation=file://" + str(profile),
        "--convert-to",
        "pdf",
        "--outdir",
        str(outdir),
        str(src),
    ]
    code, stdout, stderr = run_command(cmd, env=env)
    output = outdir / (src.stem + ".pdf")
    if code != 0 or not output.exists() or output.stat().st_size == 0:
        text = (stderr or stdout or "").lower()
        if "password" in text or "encrypted" in text:
            raise ConvertError(422, "encrypted_file", "文件已加密，请先解密后再转换")
        raise ConvertError(422, "convert_failed", "Office 转 PDF 失败，请检查文件是否损坏")
    if not read_sample(output, 5).startswith(b"%PDF"):
        raise ConvertError(422, "convert_failed", "转换结果不是有效的 PDF")
    page_count, _ = pdf_info(output)
    if page_count <= 0:
        raise ConvertError(422, "convert_failed", "转换结果没有页面")
    ensure_cjk_fonts(output)
    return output


def pdf2docx_subprocess(src, out):
    """Run pdf2docx in a child process so a hang cannot block the worker forever."""
    cmd = [sys.executable, str(Path(__file__).resolve()), "--pdf2docx", str(src), str(out)]
    code, _, _ = run_command(cmd)
    if code != 0 or not out.exists() or out.stat().st_size == 0:
        return False
    return True


def fallback_text_docx(src, out):
    """Create a valid DOCX from extracted text blocks; layout is intentionally simple."""
    import fitz
    from docx import Document
    from docx.shared import Pt

    doc = fitz.open(src)
    try:
        target = Document()
        style = target.styles["Normal"]
        style.font.name = "PingFang SC"
        style.font.size = Pt(11)
        for index, page in enumerate(doc):
            blocks = page.get_text("blocks")
            blocks.sort(key=lambda item: (round(item[1], 1), round(item[0], 1)))
            for block in blocks:
                text = str(block[4]).strip()
                if not text:
                    continue
                for line in text.splitlines():
                    line = line.strip()
                    if line:
                        target.add_paragraph(line)
            if index != doc.page_count - 1:
                target.add_page_break()
        target.save(out)
    finally:
        doc.close()


def convert_pdf_to_docx(src, out, ext):
    page_count, chars = pdf_info(src)
    if chars < PDF_MIN_TEXT_CHARS:
        raise ConvertError(422, "scanned_pdf", "这份 PDF 没有可提取的文字（可能是扫描件），请先做 OCR")
    fallback = False
    if not pdf2docx_subprocess(src, out):
        fallback_text_docx(src, out)
        fallback = True
    if not out.exists() or out.stat().st_size == 0:
        raise ConvertError(422, "convert_failed", "PDF 转 Word 失败，请检查文件是否损坏")
    if not zipfile.is_zipfile(out):
        raise ConvertError(422, "convert_failed", "转换结果不是有效的 Word 文件")
    with zipfile.ZipFile(out) as zf:
        if "word/document.xml" not in zf.namelist():
            raise ConvertError(422, "convert_failed", "转换结果缺少 Word 文档内容")
    return fallback


def convert(raw, filename, target, workdir, soffice):
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTS:
        raise ConvertError(400, "invalid_file", "仅支持 Word、PPT 与 PDF 文件")
    expected = TARGETS[ext]
    if target != expected:
        raise ConvertError(400, "invalid_target", "该文件只支持转换为 %s" % expected.upper())
    if len(raw) == 0:
        raise ConvertError(400, "invalid_file", "文件内容为空")
    if len(raw) > MAX_BYTES:
        raise ConvertError(413, "file_too_large", "文件不能超过 %d MB" % (MAX_BYTES >> 20))

    src = workdir / ("input" + ext)
    src.write_bytes(raw)
    validate_input(src, ext)

    if target == "pdf":
        output = convert_to_pdf(src, workdir, ext, soffice)
        return output.read_bytes(), "pdf", False
    if ext != ".pdf":
        raise ConvertError(400, "invalid_target", "PDF 转 Word 只支持 PDF 输入")
    out = workdir / "output.docx"
    fallback = convert_pdf_to_docx(src, out, ext)
    return out.read_bytes(), "docx", fallback


def log_event(task_id, level, **fields):
    payload = {"task": task_id, "level": level}
    payload.update(fields)
    print(json.dumps(payload, ensure_ascii=False), flush=True)


class Handler(BaseHTTPRequestHandler):
    server_version = "toolbox-office-worker"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        # Suppress default access logs: they contain no useful task data here.
        return

    def send_json(self, status, payload, extra_headers=None):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for key, value in (extra_headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path != "/ready":
            self.send_json(404, {"error": {"code": "not_found", "message": "接口不存在"}})
            return
        soffice = find_soffice()
        version = soffice_version(soffice)
        try:
            import pdf2docx  # noqa: F401
            has_pdf2docx = True
        except Exception:
            has_pdf2docx = False
        ready = bool(soffice) and has_pdf2docx
        self.send_json(200 if ready else 503, {
            "ready": ready,
            "soffice": version,
            "pdf2docx": has_pdf2docx,
            "cjk": cjk_font_hint(soffice),
        })

    def do_POST(self):
        if self.path != "/convert":
            self.send_json(404, {"error": {"code": "not_found", "message": "接口不存在"}})
            return
        task_id = uuid.uuid4().hex[:12]
        started = time.time()
        try:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0:
                raise ConvertError(400, "invalid_file", "没有收到文件内容")
            if length > MAX_BYTES:
                raise ConvertError(413, "file_too_large", "文件不能超过 %d MB" % (MAX_BYTES >> 20))
            target = (self.headers.get("X-Target") or "").strip().lower()
            if target not in ("pdf", "docx"):
                raise ConvertError(400, "invalid_target", "目标格式不正确")
            filename = urllib.parse.unquote(self.headers.get("X-Filename") or "")
            if not filename:
                raise ConvertError(400, "invalid_file", "缺少文件名")
            raw = self.rfile.read(length)
            if len(raw) != length:
                raise ConvertError(400, "invalid_file", "文件上传不完整")

            with CONVERT_LOCK:
                workdir = Path(tempfile.mkdtemp(prefix="job-", dir=str(WORK_ROOT)))
                try:
                    data, actual, fallback = convert(raw, filename, target, workdir, find_soffice())
                finally:
                    shutil.rmtree(workdir, ignore_errors=True)

            self.send_response(200)
            self.send_header("Content-Type", MIME[actual])
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            if fallback:
                self.send_header("X-Convert-Fallback", "text")
            self.end_headers()
            self.wfile.write(data)
            log_event(task_id, "ok", ext=Path(filename).suffix.lower(), target=target,
                      bytes=len(raw), out=len(data), fallback=fallback,
                      ms=int((time.time() - started) * 1000))
        except ConvertError as exc:
            log_event(task_id, "error", code=exc.code, ms=int((time.time() - started) * 1000))
            self.send_json(exc.status, {"error": {"code": exc.code, "message": exc.message}})
        except Exception as exc:
            log_event(task_id, "error", code="convert_failed", detail=type(exc).__name__,
                      ms=int((time.time() - started) * 1000))
            self.send_json(500, {"error": {"code": "convert_failed", "message": "转换失败，请稍后重试"}})


def main():
    global MAX_BYTES, CONVERT_TIMEOUT, SOFFICE_OVERRIDE, WORK_ROOT
    parser = argparse.ArgumentParser(description="Toolbox Office conversion worker")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--soffice", default="")
    parser.add_argument("--work-dir", default=str(WORK_ROOT))
    parser.add_argument("--max-mb", type=int, default=DEFAULT_MAX_MB)
    parser.add_argument("--timeout", type=int, default=DEFAULT_TIMEOUT)
    parser.add_argument("--pdf2docx", nargs=2, metavar=("SRC", "OUT"))
    args = parser.parse_args()

    if args.pdf2docx:
        from pdf2docx import Converter
        src, out = args.pdf2docx
        converter = Converter(src)
        try:
            converter.convert(out)
        finally:
            converter.close()
        return

    MAX_BYTES = max(1, args.max_mb) << 20
    CONVERT_TIMEOUT = max(10, args.timeout)
    SOFFICE_OVERRIDE = args.soffice
    WORK_ROOT = Path(args.work_dir)
    WORK_ROOT.mkdir(parents=True, exist_ok=True)

    version = soffice_version(find_soffice())
    print("office-worker listening on %s:%d (soffice: %s, max %dMB, timeout %ds)" %
          (args.host, args.port, version or "missing", MAX_BYTES >> 20, CONVERT_TIMEOUT), flush=True)
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    server.daemon_threads = True
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()

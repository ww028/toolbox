"""Private, optional CPU inference worker. Files and face crops are never persisted."""
import argparse
import base64
import hashlib
import io
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps, UnidentifiedImageError


WEIGHTS = {
    "gfpgan_1.4.onnx": "accc4757b26bdb89b32b4d3500d4f79c9dff97c1dd7c7104bf9dcb95e3311385",
    "yunet.onnx": "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
}
# FFHQ template used by GFPGAN / facexlib. YuNet orders eyes and mouth corners left to right.
TEMPLATE = np.float32([[192.98138, 239.94708], [318.90277, 240.1936], [256.63416, 314.01935],
                       [201.26117, 371.41043], [313.08905, 371.15118]])
MAX_PIXELS = 4_000_000  # 2x RGBA output: up to 64 MB on the client.
MAX_FACES = 4           # Bound latency per synchronous preview.
MAX_DELTA = 8           # Hard cap on each output RGB channel, out of 255.


def overlap(a, b):
    ax, ay, aw, ah = a[:4]
    bx, by, bw, bh = b[:4]
    return min(ax + aw, bx + bw) > max(ax, bx) and min(ay + ah, by + bh) > max(ay, by)


def verified(root, filename):
    path = root / filename
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    if digest.hexdigest() != WEIGHTS[filename]:
        raise ValueError("权重校验失败: " + filename)
    return str(path)


class Engine:
    def __init__(self, root):
        options = ort.SessionOptions()
        options.intra_op_num_threads = 4
        self.model = ort.InferenceSession(verified(root, "gfpgan_1.4.onnx"), options,
                                          providers=["CPUExecutionProvider"])
        self.detector = cv2.FaceDetectorYN.create(verified(root, "yunet.onnx"), "", (512, 512), .85)

    def detect(self, frame):
        h, w = frame.shape[:2]
        self.detector.setInputSize((w, h))
        _, rows = self.detector.detect(frame)
        return [] if rows is None else list(rows)

    def detail(self, frame, row):
        pts = row[4:14].reshape(5, 2)
        eyes = np.linalg.norm(pts[1] - pts[0])
        # Trial guardrails: skip too little evidence, extreme pose or uncertain alignment.
        if eyes < 12 or abs(pts[2, 0] - pts[:2, 0].mean()) > .45 * eyes:
            return None
        mat, _ = cv2.estimateAffinePartial2D(pts, TEMPLATE, method=cv2.LMEDS)
        if mat is None or np.max(np.linalg.norm(cv2.transform(pts[None], mat)[0] - TEMPLATE, axis=1)) > 18:
            return None
        crop = cv2.warpAffine(frame, mat, (512, 512), borderMode=cv2.BORDER_REFLECT_101)
        tensor = crop[:, :, ::-1].transpose(2, 0, 1)[None].astype(np.float32) / 127.5 - 1.
        inputs = {"input": tensor}
        if any(i.name == "weight" for i in self.model.get_inputs()):
            inputs["weight"] = np.array([.5], dtype=np.float64)
        output = self.model.run(None, inputs)[0][0]
        if not np.isfinite(output).all():
            return None
        generated = ((output.transpose(1, 2, 0)[:, :, ::-1].clip(-1, 1) + 1) * 127.5).astype(np.uint8)
        before, after = self.detect(crop), self.detect(generated)
        if len(before) != 1 or len(after) != 1:
            return None
        old, new = (item[0][4:14].reshape(5, 2) for item in (before, after))
        if np.max(np.linalg.norm(old - new, axis=1)) > .06 * np.linalg.norm(old[0] - old[1]):
            return None
        # No generated geometry/color is pasted. Transfer only a bounded high-frequency
        # luminance difference through a feathered mask, onto original-coordinate pixels.
        diff = cv2.cvtColor(generated, cv2.COLOR_BGR2GRAY).astype(np.float32) - cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        residual = np.clip(.45 * (diff - cv2.GaussianBlur(diff, (0, 0), 2)), -MAX_DELTA, MAX_DELTA)
        mask = np.zeros((512, 512), np.float32)
        cv2.ellipse(mask, (256, 293), (117, 137), 0, 0, 360, 1, -1)
        residual *= cv2.GaussianBlur(mask, (0, 0), 12)
        x, y, w, h = row[:4]
        x0, y0 = max(0, int(x)), max(0, int(y))
        x1, y1 = min(frame.shape[1], int(np.ceil(x+w))), min(frame.shape[0], int(np.ceil(y+h)))
        if x1 <= x0 or y1 <= y0:
            return None
        inverse = cv2.invertAffineTransform(mat) * 2
        inverse[:, 2] -= (2*x0, 2*y0)
        patch = cv2.warpAffine(residual, inverse, (2*(x1-x0), 2*(y1-y0)))
        encoded = np.uint8(128 + np.rint(patch))
        if not np.any(encoded != 128):
            return None
        ok, png = cv2.imencode(".png", encoded)
        if not ok:
            raise RuntimeError("编码失败")
        return dict(x=x0, y=y0, w=x1-x0, h=y1-y0, detail=base64.b64encode(png).decode("ascii"))

    def preview(self, data):
        with Image.open(io.BytesIO(data)) as im:
            if im.format not in ("JPEG", "PNG", "WEBP") or getattr(im, "n_frames", 1) != 1:
                raise ValueError("只支持静态 JPEG、PNG 或 WebP")
            if im.width * im.height > MAX_PIXELS:
                raise ValueError("试用版最多处理 400 万像素，请先导出较小的副本")
            frame = cv2.cvtColor(np.array(ImageOps.exif_transpose(im).convert("RGB")), cv2.COLOR_RGB2BGR)
        h, w = frame.shape[:2]
        scale = min(1., 1280/max(w, h))
        rows = sorted(self.detect(cv2.resize(frame, None, fx=scale, fy=scale)), key=lambda r: -r[-1])
        faces = []
        for i, row in enumerate(rows[:MAX_FACES]):
            # Don't allow an accepted patch to affect a neighbouring, unselected face.
            if any(overlap(row, other) for j, other in enumerate(rows) if i != j):
                continue
            row = row.copy()
            row[:14] /= scale
            patch = self.detail(frame, row)
            if patch is not None:
                faces.append(dict(number=i+1, **patch))
        return dict(width=w, height=h, detected=len(rows), faces=faces)


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, obj):
        payload = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        self.reply(200, {"ready": True, "maxPixels": MAX_PIXELS}) if self.path == "/ready" else self.send_error(404)

    def do_POST(self):
        if self.path != "/preview":
            return self.send_error(404)
        if not self.server.lock.acquire(False):
            return self.reply(429, {"error": {"message": "正在处理另一张照片，请稍后重试"}})
        try:
            length = int(self.headers.get("Content-Length", 0))
            if not 0 < length <= 32 << 20:
                raise ValueError("文件为空或超过试用服务容量")
            result = self.server.engine.preview(self.rfile.read(length))
        except (ValueError, OSError, UnidentifiedImageError, Image.DecompressionBombError):
            return self.reply(422, {"error": {"message": "图片不可读、不是静态图片或超过 400 万像素"}})
        except Exception:
            return self.reply(503, {"error": {"message": "推理未完成，已保留原图"}})
        finally:
            self.server.lock.release()
        self.reply(200, result)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--models", type=Path, required=True)
    parser.add_argument("--port", type=int, default=18770)
    args = parser.parse_args()
    engine = Engine(args.models)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    server.engine, server.lock = engine, threading.Lock()
    server.serve_forever()

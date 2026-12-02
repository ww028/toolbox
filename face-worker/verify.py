"""Run against the local worker with an opt-in, frontal test portrait. Never saves images."""
import argparse
import base64
import io
import json
import urllib.request
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps


def request(endpoint, data):
    req = urllib.request.Request(endpoint, data=data, headers={"Content-Type": "application/octet-stream"})
    with urllib.request.urlopen(req, timeout=60) as res:
        return json.load(res)


def verify(endpoint, path):
    with Image.open(path) as im:
        size = ImageOps.exif_transpose(im).size
    result = request(endpoint, path.read_bytes())
    assert (result["width"], result["height"]) == size, "方向或尺寸不一致"
    assert result["faces"], "无可采用候选；请人工检查输入质量，不要调松阈值以通过测试"
    for face in result["faces"]:
        x, y, w, h = [face[k] for k in ("x", "y", "w", "h")]
        assert 0 <= x < x+w <= size[0] and 0 <= y < y+h <= size[1]
        with Image.open(io.BytesIO(base64.b64decode(face["detail"]))) as patch:
            assert patch.mode == "L" and patch.size == (2*w, 2*h)
            delta = np.asarray(patch).astype(np.int16) - 128
            assert 0 < np.abs(delta).max() <= 8, "亮度改动越界或无有效细节"
    empty = io.BytesIO()
    Image.new("RGB", (128, 128), "gray").save(empty, "PNG")
    blank = request(endpoint, empty.getvalue())
    assert blank["detected"] == 0 and blank["faces"] == [], "无脸图不应生成候选"
    print(f"通过：检测 {result['detected']} 张，候选 {len(result['faces'])} 张。请继续人工核对是否像本人。")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("portrait", type=Path)
    parser.add_argument("--port", type=int, default=18770)
    args = parser.parse_args()
    verify(f"http://127.0.0.1:{args.port}/preview", args.portrait)

# 自托管老照片人脸增强（试用）

只在服务器版图片处理页提供。选图时原图已保存到当前账号的图片库。普通压缩、格式转换仍在浏览器运行；展开试用区不调用推理，点击「发送原图并预览人脸」才会把原图发送给推理服务。推理进程只监听本机，不另外保存照片或裁片，无外部推理 API。纯前端版没有此入口。

## 启用

以下命令从仓库根目录执行。示例环境为 Python 3.9、ONNX Runtime CPU，运行环境与权重放在仓库外。

```bash
AI_HOME="$HOME/.local/share/toolbox-face"
mkdir -p "$AI_HOME/models"
python3 -m venv "$AI_HOME/venv"
"$AI_HOME/venv/bin/python" -m pip install -r face-worker/requirements.txt
curl -fL --retry 2 https://huggingface.co/facefusion/models-3.0.0/resolve/main/gfpgan_1.4.onnx -o "$AI_HOME/models/gfpgan_1.4.onnx"
curl -fL --retry 2 https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx -o "$AI_HOME/models/yunet.onnx"
"$AI_HOME/venv/bin/python" face-worker/worker.py --models "$AI_HOME/models"
```

在启动**新版 Go 后端**的环境中设置 `FACE_AI_URL=http://127.0.0.1:18770`，其余数据库、登录密钥和端口沿用现有配置。先用 `curl http://127.0.0.1:18770/ready` 检查模型加载，再从「图片处理 → 选择图片 → 老照片人脸增强」试用。不设 `FACE_AI_URL` 或模型不可用时，普通图片功能照常使用。Go 和推理进程部署在同一主机网络命名空间；不要把私有推理端口暴露到公网。

模型**不随仓库分发**，启动时验证两份文件的 SHA-256，校验失败不提供预览。生成器使用 [GFPGAN](https://github.com/TencentARC/GFPGAN) 的 [v1.4 ONNX 转换资产](https://huggingface.co/facefusion/models-3.0.0/blob/main/gfpgan_1.4.onnx)；检测使用 [OpenCV Zoo YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet)。再分发前分别核对模型和第三方许可。

本机服务启动后可用一张允许测试的正面照做回归：`"$AI_HOME/venv/bin/python" face-worker/verify.py /path/to/portrait.jpg`。它检查方向、候选区域、改动幅度和空白图回退，不替代人工保真评价。

## 如何保留原貌

- 背景和未选人脸都用普通 2× 放大；每张候选脸均默认不采用，下载独立 PNG 副本。
- 五点对齐后运行 GFPGAN，再检测生成脸。眼距过小、对齐误差大、关键点偏移明显或检测含糊时不返回该候选。
- **不使用模型输出替换脸部像素或坐标。** 只返回经过羽化的高频亮度差，浏览器再将每通道改动限制在相对普通放大最多 ±8/255。肤色与黑白基调不会由生成模型重新上色。
- 阈值是试用时保守的工程选择，**不是身份认证、无形变保证或临床指标**。细小纹理仍可能不准确；如果嘴角、眼镜或年龄特征看着不对，请不要勾选。过于模糊的老照片可能几乎看不出改善。
- 试用时单任务处理、最多 400 万输入像素、按检测置信度最多检查 4 张脸。Go 端沿用实例上传字节限制。超时、模型故障会返回失败，不将普通插值冒充 AI 结果。取消等待不会中断已在执行的 CPU 算子。

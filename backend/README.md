# Backend

Go 服务入口。**当前不承载任何前端功能**，保留骨架是为了让“需要跨设备”的能力（分享链接、收藏、同步）有一个现成的落点，届时不用重建工程。

## 结构

```
backend/
├── cmd/server/          进程入口：读配置、起 HTTP server、优雅退出
├── internal/
│   ├── api/             路由与 handler（对外契约都在这里）
│   ├── service/         业务逻辑（暂时为空）
│   └── store/           数据访问（预留 MySQL）
└── migrations/          建表 SQL，按序号命名
```

## 现状

- 可启动：`go run ./cmd/server`，默认端口 `18080`（可用 `PORT` 覆盖）
- 首次启动自动建库（`toolbox`）、建表（`document`）
- 路由：
  - `GET /healthz`
  - `GET /api/v1/files`（`q` / `page` / `pageSize`）
  - `POST /api/v1/files`（multipart，字段 `files`）
  - `GET /api/v1/files/{id}`
  - `GET /api/v1/files/{id}/raw`
  - `PATCH /api/v1/files/{id}`
  - `DELETE /api/v1/files/{id}`
- 依赖仅 `github.com/go-sql-driver/mysql`

## 配置

| 环境变量 | 默认值 |
|---|---|
| `PORT` | `18080` |
| `MYSQL_DSN` | `root:@tcp(127.0.0.1:3306)/toolbox?charset=utf8mb4&parseTime=true&loc=Local` |
| `MAX_UPLOAD_MB` | `10` |
| `SILICONFLOW_API_KEY` | 空；未配置时 `POST /api/v1/ai/reading` 返回 `ai_disabled` |
| `SILICONFLOW_BASE_URL` | `https://api.siliconflow.cn/v1` |
| `SILICONFLOW_MODEL` | `Qwen/Qwen2.5-7B-Instruct` |
| `SILICONFLOW_MODEL_TRANSLATE` | 空；翻译模式专用模型，未配置时沿用 `SILICONFLOW_MODEL` |
| `AI_TIMEOUT_SECONDS` | `120` |

AI 阅读接口（均需登录）：

- `GET /api/v1/ai/config`：只返回启用状态、各模式的模型、提示词版本、`serviceId` 和接收域名，不返回 Key。
- `POST /api/v1/ai/reading`：OpenAI 兼容 SSE 透传，请求体含 `profile`（`wenyan` / `translate`，省略时默认 `wenyan`）、书名与当前页单元（单元正文含【句N】标记，页首/页尾跨页段落含少量页外文字）；服务端按模式选择提示词与模型，不接收客户端 system prompt。
- `PUT / DELETE /api/v1/ai/key`：登录；保存 / 清除当前账号的个人 AI Key。Key 由 `USER_AI_KEY_SECRET` 派生密钥加密后存入 `account_ai_key`，接口只返回是否已设置，不回显 Key；未配置该变量时返回 503。
- 每用户 + IP 限速 60 次/分钟、同时 1 个请求；日志只记录 requestId、模型、耗时、状态，不记录正文、书名或 Key。


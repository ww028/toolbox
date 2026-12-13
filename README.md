# Toolbox

自托管的工具站。第一个工具是 **Markdown 阅读器**：把 Markdown 渲染成接近飞书文档的阅读体验，支持上传、检索、目录、代码高亮、公式和任务勾选。

**图片处理**：选取静态 JPEG、PNG 或 WebP 后，原图自动加入「我的图片」。纯前端版保存在当前浏览器，服务器版上传到当前登录账号。两版都可重新打开原图，在浏览器内调整尺寸、压缩、转换格式，保存编辑设置或下载成品；每次生成结果还会自动保存为一个版本，在编辑页的「生成历史」瀑布流中切换查看。图库只展示原图封面，点进去才看到编辑功能和历史版本。服务器版的[老照片人脸增强试用](face-worker/README.md)仍需单独点击发送才会调用推理服务。详见[使用流程与支持范围](docs/design/image-tools.md)。

**电子书阅读器**：导入 EPUB 后在浏览器内阅读，支持目录跳转、翻页/滚动、字号与主题、书签、选中文字三色标记与批注，阅读进度自动保存。开启「AI 阅读」后以当前页为主：页首/页尾跨页段落整段翻译，并按句用浅绿/极淡蓝标出原文来自上一页或延续到下一页；上一页/下一页每侧最多显示最近 3 句，更多时显示淡省略号，其余本页句子保持无色。文言书默认「文言助读」（白话译文与难点短注），外语书默认「外语翻译」（左侧原文、右侧简体中文），模式按书保存并可手动切换。本地优先：导入后先保存在当前浏览器、立即可读；服务器版在卡片上点「上传到服务器」后才同步到当前账号，空间不足也不影响本地使用。纯前端版使用自备 Key，书籍只保存在当前浏览器。详见[设计与支持范围](docs/design/ebook-reader.md)。

**文件中转站（仅服务器版）**：登录后上传文件，生成 1 小时 / 1 天 / 7 天有效的公开链接与二维码；链接到期自动失效，支持复制、打开与删除。文件存磁盘、元数据存 MySQL，纯前端版显示「需要服务器版」。详见[技术方案](docs/architecture/file-transfer.md)。

**Office 转换（仅服务器版）**：Word / PPT 转 PDF，带文本层的 PDF 转 Word。转换由本机 LibreOffice 与 pdf2docx Worker 完成，不调用外部 API；扫描件 PDF 会提示需要 OCR，不做 PDF→PPT 与 Word↔PPT 这类不可靠互转。详见[技术方案](docs/architecture/office-convert.md)与 [Worker 说明](office-worker/README.md)。

首页支持按名称/描述搜索与按「阅读、图片、文件、开发」分类筛选。

完全开源（MIT），任何人都可以自行部署。

![阅读页](docs/assets/reader.png)

## 功能

- **上传**：拖拽或点选，多文件、逐文件校验结果
- **阅读**：GFM（表格 / 任务列表）、代码高亮（shiki 按语言懒加载）、KaTeX 公式、图片懒加载
- **导航**：左侧目录随滚动高亮，字号 / 正文宽度 / 深浅色可调
- **编辑**：阅读页切「编辑」进入左右双栏（左改右预览），`Cmd/Ctrl+S` 保存；服务器版带版本冲突提示
- **管理**：搜索、改名、下载原文、删除
- **勾选**：列表项与表格里的 `[ ]` 都能点，状态写回 Markdown 并持久化
- **去重**：同一内容重复上传不会产生副本

## 两种形态

同一份代码，构建时选择形态，不需要分两个分支：

| | 服务器版（默认） | 纯前端版 |
|---|---|---|
| 数据存放 | MySQL，多设备一致 | 浏览器 IndexedDB |
| 登录 | 邮箱验证码 | 不需要 |
| 共享只读链接 | 支持（Markdown 只读分享、文件中转） | 不支持 |
| 备份 | 导出 JSON / 备份数据库 | 导出 / 导入 JSON |
| 产物 | Go 单文件 + `frontend/dist` | `frontend/dist-local` 纯静态 |

```bash
pnpm build            # 服务器版
pnpm build:local      # 纯前端版：产物可直接扔到任意静态托管
pnpm dev:local        # 本地调试纯前端版（hash 路由，不依赖后端）
```

纯前端版的数据只存在当前浏览器的 IndexedDB 里，清理站点数据会丢，所以列表页提供「导出备份 / 导入备份」，用来迁移和兜底。服务器版也可以导出当前账号的 JSON 备份，但不提供覆盖式导入。

## 技术栈

| 层 | 技术 |
|---|---|
| 前端 | Vite + React 19 + TypeScript，react-markdown + remark/rehype + shiki |
| 后端 | Go（标准库 net/http）+ MySQL 8 |
| 部署 | Go 单二进制 + 静态文件 + Nginx |

## 部署（服务器）

不依赖容器，机器上有 MySQL 8 和 Nginx 就行。

```bash
git clone https://github.com/ww028/toolbox.git
cd toolbox

# 1) 后端：编译成单文件
cd backend && go build -o ../toolbox-server ./cmd/server && cd ..

# 2) 前端：生成静态文件
cd frontend && corepack enable && pnpm install && pnpm build && cd ..

# 3) 起后端（首次启动自动建库建表；登录密钥首次生成后要固定保存）
MYSQL_DSN='root:密码@tcp(127.0.0.1:3306)/toolbox?charset=utf8mb4&parseTime=true&loc=Local' \
AUTH_SECRET="$(openssl rand -hex 32)" AUTH_UID_SALT="$(openssl rand -hex 32)" \
PORT=18080 ./toolbox-server
```

把 `frontend/dist` 交给 Nginx，`frontend/nginx.conf` 是现成配置（SPA 回退 + `/api/` 反代到 `127.0.0.1:18080` + 32m 上传上限），改下 `root` 指向 `dist` 路径、`server_name` 改成你的域名：

```bash
sudo cp frontend/nginx.conf /etc/nginx/conf.d/toolbox.conf
sudo nginx -t && sudo systemctl reload nginx
```

长期运行建议交给 systemd（把 `toolbox-server` 和 `frontend/dist` 放到 `/opt/toolbox`，下面按实际路径改）：

```ini
# /etc/systemd/system/toolbox.service
[Unit]
Description=Toolbox
After=network.target mysql.service

[Service]
ExecStart=/opt/toolbox/toolbox-server
Environment=MYSQL_DSN=root:密码@tcp(127.0.0.1:3306)/toolbox?charset=utf8mb4&parseTime=true&loc=Local
Environment=AUTH_SECRET=换成固定密钥
Environment=AUTH_UID_SALT=换成固定盐（不可更换）
Restart=always

[Install]
WantedBy=multi-user.target
```

数据只在 MySQL 里，备份 `toolbox` 库即可（`mysqldump toolbox > toolbox.sql`）。

## 想用 Docker 的话

仓库不维护 `Dockerfile` / `compose`，但这套结构容器化很简单，三步：

```bash
# 1) MySQL
docker run -d --name toolbox-mysql -p 3306:3306 \
  -e MYSQL_ROOT_PASSWORD=root -e MYSQL_DATABASE=toolbox mysql:8.4

# 2) 后端（Go 官方镜像挂源码直接跑）
docker run -d --name toolbox-api -p 18080:18080 \
  -e MYSQL_DSN='root:密码@tcp(host.docker.internal:3306)/toolbox?charset=utf8mb4&parseTime=true&loc=Local' \
  -v "$PWD/backend":/src -w /src golang:1.24 go run ./cmd/server

# 3) 前端（先构建，再用 Nginx 镜像托管）
cd frontend && pnpm build && cd ..
cp frontend/nginx.conf /tmp/toolbox-nginx.conf
sed -i 's#http://127.0.0.1:18080#http://host.docker.internal:18080#' /tmp/toolbox-nginx.conf
docker run -d --name toolbox-web -p 8080:80 \
  -v "$PWD/frontend/dist":/usr/share/nginx/html:ro \
  -v /tmp/toolbox-nginx.conf:/etc/nginx/conf.d/default.conf:ro nginx:1.27-alpine
```

Linux 上 `host.docker.internal` 需要加 `--add-host=host.docker.internal:host-gateway`。MySQL 数据在容器内，正式用请挂个数据卷，别只靠容器本身。

## 本地开发

前置：Go 1.24+、Node 22+、pnpm 10+、MySQL 8。先确认版本：

```bash
go version        # go1.24 以上
node -v           # v22 以上
corepack enable   # 没装 pnpm 时先开 corepack
pnpm -v           # 10 以上
mysql --version   # 8.0 以上
```

### 1. 准备 MySQL

本机已有 MySQL 可跳过。没有的话用 Docker 起一个：

```bash
docker run -d --name toolbox-mysql -p 3306:3306 \
  -e MYSQL_ROOT_PASSWORD=root -e MYSQL_DATABASE=toolbox mysql:8.4
```

库表不用手动建：后端启动时若库不存在会自动 `CREATE DATABASE`，再按 `backend/migrations/` 里的 SQL 建表。

### 2. 后端（终端 A）

```bash
cd backend
go run ./cmd/server
```

默认连 `root:@tcp(127.0.0.1:3306)/toolbox`（root 免密）。如果你的 MySQL 有密码或不在 3306，改 DSN：

```bash
MYSQL_DSN='root:你的密码@tcp(127.0.0.1:3306)/toolbox?charset=utf8mb4&parseTime=true&loc=Local' go run ./cmd/server
```

看到 `backend listening on :18080` 就是起来了，可以先验证接口：

```bash
curl http://127.0.0.1:18080/api/v1/files   # 期望 {"items":[],"page":1,"pageSize":20,"total":0}
```

### 3. 前端（终端 B）

```bash
cd frontend
pnpm install
pnpm dev
```

打开 <http://localhost:5173>。开发态 `/api` 由 Vite 代理到 `127.0.0.1:18080`，改了后端端口要同步改 `frontend/vite.config.ts` 里的 proxy。

### 不用 Docker 的正式部署

```bash
# 后端：编译成单文件，DSN 指向你的库
cd backend && go build -o ../toolbox-server ./cmd/server && MYSQL_DSN='...' ../toolbox-server

# 前端：静态产物
cd frontend && pnpm build   # 输出 frontend/dist
```

把 `dist/` 交给 Nginx 托管，并把 `/api/` 反代到后端即可。`frontend/nginx.conf` 就是一份现成配置（SPA 回退 + `/api/` 反代 + 256m 上传上限 + 公开页 noindex），可以直接照抄改域名。

## Office 转换（可选）

仅服务器版需要。先安装 LibreOffice 与中文字体，再启动 Worker：

```bash
# macOS
brew install --cask libreoffice

# Linux
sudo apt install libreoffice-writer libreoffice-impress fonts-noto-cjk

# Python 依赖（放在仓库外）
python3 -m venv ~/.local/share/toolbox-office/venv
~/.local/share/toolbox-office/venv/bin/pip install -r office-worker/requirements.txt

# 启动 Worker，只监听本机
~/.local/share/toolbox-office/venv/bin/python office-worker/worker.py \
  --port 18771 --work-dir /tmp/toolbox-office-jobs --max-mb 50
```

启动 Go 后端时设置 `OFFICE_WORKER_URL=http://127.0.0.1:18771`，然后访问 `/tools/office-convert`。先用 `curl http://127.0.0.1:18771/ready` 确认 `ready` 与 `cjk` 都为 `true`；`cjk=false` 时中文 PDF 会返回 `cjk_font_missing`，不会输出空白中文。完整说明见 [office-worker/README.md](office-worker/README.md)。

## 常见问题

- **上传报 413**：超过 `MAX_UPLOAD_MB`（电子书为 `EBOOK_MAX_MB`，文件中转站为 `TRANSFER_MAX_MB`，Office 转换为 `CONVERT_MAX_MB`），若走 Nginx 还要同步调大 `client_max_body_size`，几处一起改。
- **页面能开但接口 404 / 请求失败**：后端端口（默认 `18080`）与 `vite.config.ts` 里的 proxy 不一致；默认没用 `8080` 是因为它常被别的服务占用。
- **连不上 MySQL**：`localhost` 在部分系统会走 IPv6 导致 `connection refused`，把 DSN 里的主机写成 `127.0.0.1`。
- **Nginx 返回 502**：后端没起来或端口不对，先 `curl http://127.0.0.1:18080/api/v1/files` 确认；systemd 跑的话看 `journalctl -u toolbox -f`。
- **Windows**：用 Git Bash 或 WSL 执行上面的命令，DSN 写法相同。

## 配置

后端全部通过环境变量配置：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `18080` | 监听端口 |
| `LISTEN` | `0.0.0.0` | 监听地址；放在 nginx 后面时设成 `127.0.0.1`，别让端口直接暴露 |
| `MYSQL_DSN` | `root:@tcp(127.0.0.1:3306)/toolbox?charset=utf8mb4&parseTime=true&loc=Local` | 连接串 |
| `MAX_UPLOAD_MB` | `10` | Markdown / 图片等原图上传的单文件大小上限 |
| `EBOOK_MAX_MB` | `200` | 单本 EPUB 上传上限；与普通文件分开配置，需同时满足账号存储配额 |
| `TRANSFER_MAX_MB` | `200` | 文件中转站单文件大小上限 |
| `TRANSFER_DIR` | `./data/transfers` | 中转站文件落盘目录，部署时建议指向独立数据盘 |
| `DEFAULT_QUOTA_MB` | `200` | 每个账号的默认存储配额；后台可对单个账号覆盖 |
| `MIN_FREE_DISK_MB` | `2048` | 剩余空间低于此值时拒绝上传；与别的服务共用磁盘时必设，避免把整台机器写满 |
| `OFFICE_WORKER_URL` | 空 | Office 转换 Worker 地址，如 `http://127.0.0.1:18771`；为空时转换接口返回 503 |
| `CONVERT_MAX_MB` | `50` | Office 转换单文件大小上限 |

AI（可选，出行清单的「AI 整理」与电子书 AI 共用）：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `SILICONFLOW_API_KEY` | 空 | 服务端 AI Key；不配置时服务器版 AI 入口提示未启用 |
| `SILICONFLOW_BASE_URL` | `https://api.siliconflow.cn/v1` | OpenAI 兼容地址 |
| `SILICONFLOW_MODEL` | `Qwen/Qwen2.5-7B-Instruct` | 默认模型 |
| `SILICONFLOW_MODEL_TRANSLATE` | 空 | 电子书翻译模型，空时沿用默认模型 |
| `SILICONFLOW_MODEL_CHECKLIST` | 空 | 出行清单 AI 整理模型，空时沿用默认模型 |
| `USER_AI_KEY_SECRET` | 空 | 服务器版个人 AI Key 的加密密钥，至少 16 字符；为空或过短时不开放个人 Key |
| `AI_TIMEOUT_SECONDS` | `120` | 单次上游请求超时 |

登录相关（服务器版必填前两项，否则文件接口会返回 503）：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `AUTH_SECRET` | 无 | 签名 Cookie 的密钥；轮换后所有人需重新登录，数据不受影响 |
| `AUTH_UID_SALT` | 无 | 由邮箱派生账号 ID 的盐；**必须长期固定**，换了等于账号对不上 |
| `AUTH_SESSION_DAYS` | `7` | 登录态有效期（天）；必须小于 auth 的 30 天 |
| `AUTH_CODE_TTL_SECONDS` | `600` | 验证码有效期（秒） |
| `AUTH_ALLOWED_EMAILS` | 空 | 逗号分隔的白名单，空表示不限制（与后台维护的名单取并集）；自托管建议填上 |
| `ADMIN_EMAILS` | 空 | 逗号分隔的管理员邮箱；命中的邮箱登录时自动获得后台权限，删掉不会自动撤权 |
| `AUTH_EMAIL_PROVIDER` | `resend` | 发信方式：`resend` / `dev`（只打日志） |
| `RESEND_API_KEY` / `AUTH_EMAIL_FROM` | 无 | Resend 凭据与发件地址，如 `Toolbox <login@send.example.com>` |

登录白名单有两处来源，取并集：`AUTH_ALLOWED_EMAILS`（部署时写死）与后台 `/admin` 页面维护的表（可加精确邮箱，也可加整个域名，如 `example.com` 放行该域所有地址）。两处都为空时不限制注册，适合单人自用。`ADMIN_EMAILS` 命中的邮箱登录时会自动提权成管理员。
| `AUTH_COOKIE_SECURE` | `0` | 走 HTTPS 时设为 `1` |
| `AUTH_DEV_LOGIN` | `0` | `1` 时登录页出现「跳过验证码」入口，仅本地联调使用 |
| `AUTH_DEV_CODE` | `0` | `1` 时把验证码写服务端日志 |
| `AUTH_SSO_BASE_URL` | 空 | 统一登录站间接口地址，同机部署填 `http://127.0.0.1:8095` |
| `AUTH_SSO_PUBLIC_URL` | 空 | 浏览器跳转的登录页，如 `https://auth.allenwei.top` |
| `AUTH_SP_SECRET` | 空 | 与 auth 的 `SP_SECRET` 一致，换 ticket 时放在 `X-SP-Key` |
| `AUTH_SP_HOST` | 空 | 本站 host，必须在 auth 的 `SP_ALLOWED_HOSTS` 里 |
| `APP_BASE_URL` | 取请求 Host | 拼本站回调地址，如 `https://tool.allenwei.top` |
| `AUTH_SESSION_CHECK_SECONDS` | `40` | 会话体检缓存秒数，也是撤销/封禁生效的最大延迟 |

统一登录的五个变量（`AUTH_SP_HOST` 以上四项 + 可选 `APP_BASE_URL`）全配才启用，缺一项就退回
原来的验证码登录。SSO 回调里同样会判 `AUTH_ALLOWED_EMAILS` 与后台名单，不会绕过白名单。

统一登录签发的会话里带 auth 的 `sid`，每次读会话会按 `AUTH_SESSION_CHECK_SECONDS` 缓存向
auth 确认一次：账号被禁用、或用户从别的站点退出时，本站会话立刻失效。本站登出会调 auth
的 `/api/session/revoke` 撤销这一次登录，另外两个站点随后自行下线。auth 不可达时按有效
处理，避免它挂掉把所有人挡在门外。本地验证码登录的会话不带 `sid`，不受其他站点登出影响。

前端构建期可选 `VITE_API_BASE`，默认 `/api/v1`（同域部署无需设置）。

### 登录与账号

- 首次启动设好 `AUTH_SECRET`、`AUTH_UID_SALT` 后，登录页用邮箱收 6 位验证码；第一次登录自动建账号
- 若库里已有登录前上传的文档（`owner` 为空），**第一个登录的账号会自动接手**，之后的账号互相看不到对方文件
- 开发模式没配 `AUTH_SECRET` / `AUTH_UID_SALT` 时，后端会生成一份密钥缓存到本地（macOS 为 `~/Library/Caches/toolbox/dev-auth.json`），重启后账号与文件归属不变；正式部署请显式配置这两个变量
- 还没有发信通道时，用 `AUTH_DEV_LOGIN=1 AUTH_DEV_CODE=1` 启动，登录页会出现「跳过验证码，直接登录」，输入任意合法邮箱即可，验证码同时打到日志
- 登录态是 HMAC 签名 Cookie，不建会话表；退出只是清 Cookie，要强制全员下线就轮换 `AUTH_SECRET`

## API

统一前缀 `/api/v1`：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/files` | 列表，支持 `q` / `page` / `pageSize` |
| POST | `/files` | 上传，`multipart/form-data`，字段 `files` |
| GET | `/files/{id}` | 详情（含正文） |
| GET | `/files/{id}/raw` | 下载原文 |
| PATCH | `/files/{id}` | 改名 |
| PUT | `/files/{id}/content` | 保存正文，`baseRevision` 乐观锁 |
| DELETE | `/files/{id}` | 删除 |

认证（`/auth` 均为同源 JSON，Cookie 名为 `toolbox_session`）：

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/auth/request` | 发送验证码 `{email}`，带 60 秒冷却 |
| POST | `/auth/verify` | 校验验证码 `{email, code}`，成功后下发 Cookie |
| POST | `/auth/dev-login` | 仅 `AUTH_DEV_LOGIN=1`：跳过验证码直接登录，本地联调用 |
| GET | `/auth/me` | 是否已登录、是否开启开发登录 |
| POST | `/auth/logout` | 清 Cookie |

文件接口全部要求登录，未登录返回 `401 unauthenticated`，且只能访问自己上传的文件。

共享只读链接：

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/files/{id}/share` | 生成（或轮换）只读链接，返回 `{token, path}` |
| DELETE | `/files/{id}/share` | 撤销链接，旧地址立即 404 |
| GET | `/share/{token}` | 公开读取，**无需登录**；链接即凭证，不会出现在列表里 |

拿到 `/s/{token}` 的人可以只读查看这份 Markdown，不能勾选、改名、下载或看到其他文件。

电子书（全部要求登录，按账号隔离）：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/ebooks` | 书架列表，返回书名、作者、封面标记、阅读进度与书签/批注 |
| POST | `/ebooks` | `multipart/form-data`：`file`（EPUB）、可选 `cover`、`metadata` JSON；同一账号相同文件自动去重 |
| GET | `/ebooks/{id}/raw` | 下载 EPUB 原文 |
| GET | `/ebooks/{id}/cover` | 读取封面 |
| PATCH | `/ebooks/{id}` | 更新书名、作者、阅读位置、进度、书签、批注或 AI 模式 |
| DELETE | `/ebooks/{id}` | 删除书籍与阅读状态 |

电子书占用账号存储配额（原文件 + 封面）；服务器版采用本地优先：导入先保存在浏览器，用户点书架卡片上的「上传到服务器」后才上传到账号，成功后删除本地副本，失败则保留本地继续使用。

文件中转站：

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/transfers` | 登录；`multipart/form-data` 字段 `file` 与 `expiresIn`（`1h` / `1d` / `7d`） |
| GET | `/transfers` | 登录；列出自己未过期的上传 |
| DELETE | `/transfers/{id}` | 登录；删除记录与磁盘文件 |
| GET | `/public/transfers/{token}` | 公开；文件名、大小、MIME、过期时间 |
| GET | `/public/transfers/{token}/raw` | 公开；下载文件，链接即凭证 |

公开页路径为 `/t/{token}`，无需登录，响应带 `X-Robots-Tag: noindex`。文件存 `TRANSFER_DIR` 磁盘目录，数据库只存元数据；过期记录会在上传/列表/公开访问时顺手清理，并每小时后台清理一次。

Office 转换：

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/convert` | 登录；`multipart/form-data` 字段 `file` 与 `target`（`pdf` / `docx`）；成功直接返回文件字节 |

Word / PPT 只能转 `pdf`，PDF 只能转 `docx`；扫描件、加密文件与超限文件返回明确错误。转换 Worker 的安装与接口见 [office-worker/README.md](office-worker/README.md)。

出行清单（全部要求登录，按账号隔离）：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET / POST | `/checklists` | 列表 / 新建清单（分组与物品 JSON） |
| GET / PUT / DELETE | `/checklists/{id}` | 详情 / 保存定义（`baseRevision` 乐观锁）/ 删除（连带历史） |
| PUT / DELETE | `/checklists/{id}/state` | 保存 / 重置当前勾选状态 |
| POST | `/checklists/{id}/complete` | 完成检查，服务端生成历史快照并清空勾选 |
| GET | `/checklists/{id}/runs` | 历史记录列表 |
| DELETE | `/checklists/{id}/runs/{runId}` | 删除单条历史 |
| POST | `/ai/checklist` | 登录；AI 整理粘贴文本，返回模型输出的 JSON 文本 |
| PUT / DELETE | `/ai/key` | 登录；保存 / 清除个人 AI Key，只存密文、不回显 |
| POST / DELETE | `/checklists/{id}/share` | 登录；生成 / 撤销清单公开只读链接 |
| GET | `/share/checklist/{token}` | 公开只读；返回清单定义，无需登录 |

两版都可在清单库导出单个 JSON 备份（服务器版导出当前账号的清单与历史）；覆盖式导入仅纯前端版提供。AI 整理在纯前端版由用户本机配置 SiliconFlow Key，直接请求 SiliconFlow；服务器版走 `/ai/checklist`，默认使用服务端 Key，用户也可在「AI 设置」填写个人 Key（加密存服务端、只影响自己的请求）。服务器版还可为清单生成公开只读分享链接，对方无需登录即可查看清单定义并复制到自己的清单。

错误统一为 `{"error":{"code":"...","message":"..."}}`。

## 目录结构

```
toolbox/
├── docs/         需求、技术方案、截图
├── frontend/     Vite + React 前端
├── backend/      Go 服务（cmd / internal / migrations）
└── scripts/      辅助脚本
```

新增一个工具：在 `frontend/src/tools/<slug>/` 建目录，并在 `tools/registry.ts` 注册一条元数据。

## 设计约定

1. 前端只有一个出网口 `frontend/src/lib/api`，页面不直接写接口地址。
2. 后端只承担需要跨设备的能力，纯本地能完成的（如渲染）放前端。
3. 渲染管线不开启 `rehype-raw`，Markdown 内的 HTML 按文本处理，规避 XSS。

## 文档

- 需求：`docs/product/markdown-reader.md`
- 技术方案：`docs/architecture/markdown-reader.md`
- 双形态与仓储层：`docs/architecture/dual-mode.md`
- 出行清单：`docs/architecture/packing-list.md`
- 出行清单 AI 整理：`docs/architecture/packing-list-ai.md`
- AI 设置中心：`docs/architecture/ai-settings.md`

## License

[MIT](LICENSE)

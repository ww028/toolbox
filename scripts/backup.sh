#!/bin/bash
# toolbox 每日备份：只备「数据」，不备「媒体」。
#
# 判断标准：
#   document.content    用户的 Markdown 正文 —— 是数据，必须备
#   account / quota     账号与配额       —— 是数据，必须备
#   checklist / checklist_run  出行清单与检查历史 —— 是数据，必须备
#   image_library.*     原图 LONGBLOB    —— 是媒体，不备（体积占九成，且原图在用户手里）
#   image_version.*     生成版本 LONGBLOB —— 派生数据，不备
#   transfer_file.*     中转站元数据      —— 文件本身有 24h TTL，不备
#   ebook_library.*     EPUB LONGBLOB    —— 是媒体，不备（EPUB 是 zip，gzip 压不动，
#                                           一本 8MB 会让 dump 直接涨 8MB；原书在用户手里）
#
# 四张被排除的表仍然导出 CREATE TABLE，恢复后结构齐全、内容为空，
# 用户重新上传即可，不会出现「表不存在」的报错。
# 代价：ebook_library 里的阅读进度 / 书签 / 标注随书体一起不备份。
#
# 恢复方式：
#   gunzip -c /root/toolbox-backups/toolbox-YYYYMMDD.sql.gz | mysql toolbox
#
# 由 root crontab 每天 05:40 调用，保留 7 天。
set -euo pipefail

BK=${TOOLBOX_BACKUP_DIR:-/root/toolbox-backups}
ENV_FILE=${TOOLBOX_ENV_FILE:-/opt/toolbox/toolbox.env}
STAMP=$(date +%Y%m%d)
OUT="$BK/toolbox-$STAMP.sql.gz"

mkdir -p "$BK"
chmod 700 "$BK"

if [ ! -r "$ENV_FILE" ]; then
  echo "$(date '+%F %T') backup FAILED: 读不到 $ENV_FILE" >&2
  exit 1
fi

# 从 env 里的 MYSQL_DSN 解析连接参数。密码不进命令行，改用 MYSQL_PWD。
# 纯 bash 展开解析，不依赖 python：cron 环境的 PATH 往往只有最小集。
DSN_LINE=$(sed -nE 's/^[[:space:]]*MYSQL_DSN=//p' "$ENV_FILE" | head -n 1)
DSN_LINE=${DSN_LINE%\"}; DSN_LINE=${DSN_LINE#\"}
DSN_LINE=${DSN_LINE%\'}; DSN_LINE=${DSN_LINE#\'}
DSN_LINE=${DSN_LINE%"${DSN_LINE##*[! ]}"}

if [ -z "$DSN_LINE" ]; then
  echo "$(date '+%F %T') backup FAILED: $ENV_FILE 里没有 MYSQL_DSN" >&2
  exit 1
fi

# 形如 user:pass@tcp(host:port)/db?params，也兼容不带 tcp() 与不带端口的写法
DB_USER=${DSN_LINE%%:*}
_dsn_rest=${DSN_LINE#*:}
DB_PASS=${_dsn_rest%%@*}
_dsn_hostpart=${_dsn_rest#*@}
_dsn_hostpart=${_dsn_hostpart#tcp\(}
_dsn_hostport=${_dsn_hostpart%%\)*}
DB_HOST=${_dsn_hostport%%:*}
DB_PORT=${_dsn_hostport#*:}
[ "$DB_PORT" = "$_dsn_hostport" ] && DB_PORT=3306
_dsn_tail=${_dsn_hostpart#*/}
DB_NAME=${_dsn_tail%%\?*}

if [ -z "${DB_NAME:-}" ] || [ -z "${DB_USER:-}" ]; then
  echo "$(date '+%F %T') backup FAILED: MYSQL_DSN 解析失败（$DSN_LINE）" >&2
  exit 1
fi

if [ -z "${DB_NAME:-}" ]; then
  echo "$(date '+%F %T') backup FAILED: MYSQL_DSN 解析结果为空" >&2
  exit 1
fi

export MYSQL_PWD="$DB_PASS"
DUMP=(mysqldump -h "$DB_HOST" -P "$DB_PORT" -u "$DB_USER"
      --single-transaction --quick --no-tablespaces --default-character-set=utf8mb4
      --set-gtid-purged=OFF --skip-comments)

TMP=$(mktemp "$BK/.toolbox-$STAMP.XXXXXX.sql")
CHECK=$(mktemp "$BK/.toolbox-$STAMP.XXXXXX.check")
trap 'rm -f "$TMP" "$CHECK"' EXIT

{
  # 数据表：文档正文与账号，体积小、压缩率高
  "${DUMP[@]}" \
    --ignore-table="$DB_NAME.image_library" \
    --ignore-table="$DB_NAME.image_version" \
    --ignore-table="$DB_NAME.transfer_file" \
    --ignore-table="$DB_NAME.ebook_library" \
    "$DB_NAME"

  echo ""
  echo "-- 以下四张表只备份结构：媒体二进制不进入备份（见脚本头部说明）"
  "${DUMP[@]}" --no-data "$DB_NAME" image_library image_version transfer_file ebook_library
  echo "-- media tables are structure-only"
} > "$TMP"

chmod 600 "$TMP"
gzip -9 -c "$TMP" > "$OUT"
chmod 600 "$OUT"

# 0 字节或损坏的备份比没有更危险，必须当场发现
SIZE=$(wc -c < "$OUT" | tr -d ' ')
if [ "$SIZE" -lt 1024 ]; then
  echo "$(date '+%F %T') backup FAILED: 包只有 ${SIZE}B" >&2
  rm -f "$OUT"
  exit 1
fi

# 解压到临时文件再检查：直接 pipe 给 grep -q 会让 gzip 收到 broken pipe，
# 在 pipefail 下被误判成压缩包损坏。
if ! gunzip -c "$OUT" > "$CHECK" 2>/dev/null; then
  echo "$(date '+%F %T') backup FAILED: 压缩包解不开" >&2
  rm -f "$OUT"
  exit 1
fi

# 备份里必须真的包含文档表，防止哪天参数写错静默产出空包
if ! grep -q 'CREATE TABLE `document`' "$CHECK"; then
  echo "$(date '+%F %T') backup FAILED: 包里没有 document 表结构" >&2
  rm -f "$OUT"
  exit 1
fi

# 出行清单也是纯数据，必须确认表结构在备份里
if ! grep -q 'CREATE TABLE `checklist`' "$CHECK"; then
  echo "$(date '+%F %T') backup FAILED: 包里没有 checklist 表结构" >&2
  rm -f "$OUT"
  exit 1
fi

# 电子书表按媒体处理（只备结构），但仍要确认结构在里面，否则恢复后表都不存在
if ! grep -q 'CREATE TABLE `ebook_library`' "$CHECK"; then
  echo "$(date '+%F %T') backup FAILED: 包里没有 ebook_library 表结构" >&2
  rm -f "$OUT"
  exit 1
fi

find "$BK" -maxdepth 1 -name 'toolbox-*.sql.gz' -mtime +7 -delete

echo "$(date '+%F %T') backup ok ($(du -h "$OUT" | cut -f1))" >> "$BK/backup.log"

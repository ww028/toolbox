-- 配额统计需要按账号汇总字节数。LONGBLOB 每次 SUM(LENGTH()) 都要读全部数据，
-- 因此在写入时把长度落到普通列上，汇总只扫索引/小列。
ALTER TABLE image_library ADD COLUMN bytes BIGINT UNSIGNED NOT NULL DEFAULT 0;

ALTER TABLE image_version ADD COLUMN bytes BIGINT UNSIGNED NOT NULL DEFAULT 0;

UPDATE image_library SET bytes = LENGTH(original) + COALESCE(LENGTH(thumb), 0);

UPDATE image_version SET bytes = LENGTH(content);

-- 配额覆盖：没有行时按 DEFAULT_QUOTA_MB 兜底，有了行就以这里的值为准。
CREATE TABLE IF NOT EXISTS account_quota (
  uid         VARCHAR(64)     NOT NULL PRIMARY KEY,
  quota_bytes BIGINT UNSIGNED NOT NULL,
  note        VARCHAR(255)    NOT NULL DEFAULT '',
  updated_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

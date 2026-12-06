-- 多用户归属：文档按 owner(uid) 隔离；同一账号内按 checksum 去重
ALTER TABLE document ADD COLUMN owner VARCHAR(64) NOT NULL DEFAULT '' AFTER id;
ALTER TABLE document DROP INDEX uk_checksum;
ALTER TABLE document ADD UNIQUE KEY uk_owner_checksum (owner, checksum);
-- 只读共享链接：只存 token 的 SHA-256，原文不落库
ALTER TABLE document ADD COLUMN share_token_hash CHAR(64) NULL;
ALTER TABLE document ADD UNIQUE KEY uk_share_token (share_token_hash);
-- 账号登记：认证本身是无状态 Cookie，这张表只用于管理员与存量认领审计
CREATE TABLE IF NOT EXISTS account (
  uid           VARCHAR(64)  PRIMARY KEY,
  email         VARCHAR(255) NOT NULL,
  role          VARCHAR(16)  NOT NULL DEFAULT 'member',
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

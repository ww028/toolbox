-- 服务器版个人 AI Key：只存密文与 nonce，不存明文；一人一条，按 uid 覆盖
CREATE TABLE IF NOT EXISTS account_ai_key (
  uid        VARCHAR(64)  PRIMARY KEY,
  ciphertext TEXT         NOT NULL,
  nonce      VARCHAR(32)  NOT NULL,
  updated_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

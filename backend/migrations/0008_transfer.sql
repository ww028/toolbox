CREATE TABLE IF NOT EXISTS transfer_file (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  owner VARCHAR(128) NOT NULL,
  token CHAR(64) NOT NULL,
  filename VARCHAR(255) NOT NULL,
  mime VARCHAR(128) NOT NULL,
  size BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  UNIQUE KEY uk_transfer_token (token),
  KEY idx_transfer_owner (owner),
  KEY idx_transfer_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

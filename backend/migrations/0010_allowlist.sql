-- 登录白名单：环境变量 AUTH_ALLOWED_EMAILS 是只读种子，这里是后台可维护的部分。
-- kind=email 精确匹配，kind=domain 匹配该域下任意地址（如 example.com 放行 *@example.com）。
-- 两处都为空时不限制注册（自托管默认行为）。
CREATE TABLE IF NOT EXISTS login_allowlist (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  pattern    VARCHAR(190) NOT NULL,
  kind       ENUM('email','domain') NOT NULL DEFAULT 'email',
  note       VARCHAR(190) NOT NULL DEFAULT '',
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_pattern (pattern)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

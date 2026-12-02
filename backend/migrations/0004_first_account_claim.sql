CREATE TABLE IF NOT EXISTS first_account_claim (
  id TINYINT UNSIGNED PRIMARY KEY,
  uid VARCHAR(64) NULL,
  closed BOOLEAN NOT NULL DEFAULT FALSE
) ENGINE=InnoDB;

-- 旧库只有秒级登记时间。最早账号不唯一时关闭自动认领，不能猜测归属。
INSERT INTO first_account_claim (id, uid, closed)
SELECT 1, IF(COUNT(*) = 1, MIN(uid), NULL), COUNT(*) > 1
FROM account
WHERE created_at = (SELECT MIN(created_at) FROM account)
ON DUPLICATE KEY UPDATE id = 1;

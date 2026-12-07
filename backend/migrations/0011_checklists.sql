CREATE TABLE IF NOT EXISTS checklist (
  id               BIGINT AUTO_INCREMENT PRIMARY KEY,
  owner            VARCHAR(128) NOT NULL,
  name             VARCHAR(128) NOT NULL,
  payload          JSON NOT NULL,
  state            JSON NULL,
  state_started_at DATETIME NULL,
  revision         INT NOT NULL DEFAULT 1,
  created_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_checklist_owner (owner, updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS checklist_run (
  id            BIGINT AUTO_INCREMENT PRIMARY KEY,
  checklist_id  BIGINT NOT NULL,
  owner         VARCHAR(128) NOT NULL,
  name          VARCHAR(128) NOT NULL,
  started_at    DATETIME NULL,
  completed_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  total         INT NOT NULL,
  packed        INT NOT NULL,
  snapshot      JSON NOT NULL,
  KEY idx_checklist_run (owner, checklist_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS image_library (
  id BIGINT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  owner VARCHAR(128) NOT NULL,
  filename VARCHAR(255) NOT NULL,
  mime VARCHAR(32) NOT NULL,
  original LONGBLOB NOT NULL,
  settings JSON NULL,
  revision INT NOT NULL DEFAULT 1,
  INDEX idx_image_owner (owner, id)
)

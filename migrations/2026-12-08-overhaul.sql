-- Parking overhaul migration (idempotent; MySQL + MariaDB safe)
CREATE TABLE IF NOT EXISTS personal_access_tokens (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  tokenable_type VARCHAR(255) NOT NULL,
  tokenable_id BIGINT UNSIGNED NOT NULL,
  name VARCHAR(255) NOT NULL,
  token VARCHAR(64) NOT NULL,
  abilities TEXT NULL,
  last_used_at TIMESTAMP NULL DEFAULT NULL,
  expires_at TIMESTAMP NULL DEFAULT NULL,
  created_at TIMESTAMP NULL DEFAULT NULL,
  updated_at TIMESTAMP NULL DEFAULT NULL,
  UNIQUE KEY personal_access_tokens_token_unique (token),
  KEY personal_access_tokens_tokenable_type_tokenable_id_index (tokenable_type, tokenable_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
SET @s = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'role') = 0, 'ALTER TABLE users ADD COLUMN role ENUM(''admin'',''attendant'') NOT NULL DEFAULT ''attendant''', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
SET @s = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'active') = 0, 'ALTER TABLE users ADD COLUMN active TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
SET @s = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'phone') = 0, 'ALTER TABLE users ADD COLUMN phone VARCHAR(20) NULL', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
SET @s = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'failed_logins') = 0, 'ALTER TABLE users ADD COLUMN failed_logins INT NOT NULL DEFAULT 0', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
SET @s = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'locked_until') = 0, 'ALTER TABLE users ADD COLUMN locked_until DATETIME NULL', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
SET @s = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'categories' AND COLUMN_NAME = 'price') = 0, 'ALTER TABLE categories ADD COLUMN price DECIMAL(10,2) NOT NULL DEFAULT 200', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
SET @s = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'parkings' AND COLUMN_NAME = 'paid_at') = 0, 'ALTER TABLE parkings ADD COLUMN paid_at DATETIME NULL', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
SET @s = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'parkings' AND COLUMN_NAME = 'paid_by') = 0, 'ALTER TABLE parkings ADD COLUMN paid_by INT NULL', 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
ALTER TABLE parkings MODIFY departure_dates VARCHAR(255) NULL;
CREATE TABLE IF NOT EXISTS sms_log (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  user_id INT NULL,
  kind ENUM('receipt','debt','bulk') NOT NULL,
  recipients INT NOT NULL DEFAULT 0,
  message TEXT,
  response TEXT,
  created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP
) DEFAULT CHARSET=utf8mb4;
UPDATE users SET role='admin' WHERE id=1;
UPDATE parkings SET paid_at = created_at WHERE payment_status='paid' AND paid_at IS NULL;
UPDATE parkings SET parking_status='completed' WHERE parking_status='complete';
UPDATE locations SET status=1 WHERE status IS NULL;
-- Merge vehicles whose normalized plates collide (survivor = MIN(id)), BEFORE normalizing plates
DROP TEMPORARY TABLE IF EXISTS tmp_grp;
CREATE TEMPORARY TABLE tmp_grp AS
  SELECT v.id, g.keep_id FROM vehicles v
  JOIN (SELECT UPPER(REPLACE(REPLACE(plate_number,' ',''),'-','')) np, MIN(id) keep_id, COUNT(*) n FROM vehicles GROUP BY np) g
    ON g.np = UPPER(REPLACE(REPLACE(v.plate_number,' ',''),'-','')) AND g.n > 1;
UPDATE vehicles k JOIN (
  SELECT g.keep_id, SUBSTRING_INDEX(GROUP_CONCAT(v.phone ORDER BY v.updated_at DESC, v.id DESC SEPARATOR ','), ',', 1) ph
  FROM tmp_grp g JOIN vehicles v ON v.id = g.id WHERE v.phone IS NOT NULL AND v.phone <> '' GROUP BY g.keep_id
) x ON x.keep_id = k.id SET k.phone = x.ph;
UPDATE parkings p JOIN tmp_grp g ON p.vehicle_id = g.id AND g.id <> g.keep_id SET p.vehicle_id = g.keep_id;
DELETE v FROM vehicles v JOIN tmp_grp g ON v.id = g.id AND g.id <> g.keep_id;
DROP TEMPORARY TABLE IF EXISTS tmp_grp;
UPDATE vehicles SET plate_number = UPPER(REPLACE(REPLACE(plate_number,' ',''),'-',''));
-- Indexes last: if one fails, the app still works. Prefix only on char/text columns.
SET @s = IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'parkings' AND INDEX_NAME = 'idx_parkings_vehicle') = 0, CONCAT('ALTER TABLE parkings ADD INDEX idx_parkings_vehicle (', 'vehicle_id', ')'), 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
SET @s = IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'parkings' AND INDEX_NAME = 'idx_parkings_status_loc') = 0, CONCAT('ALTER TABLE parkings ADD INDEX idx_parkings_status_loc (', IF((SELECT DATA_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'parkings' AND COLUMN_NAME = 'parking_status') IN ('char','varchar','tinytext','text','mediumtext','longtext'), 'parking_status(20)', 'parking_status'), ', ', IF((SELECT DATA_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'parkings' AND COLUMN_NAME = 'location_id') IN ('char','varchar','tinytext','text','mediumtext','longtext'), 'location_id(20)', 'location_id'), ')'), 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
SET @s = IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'parkings' AND INDEX_NAME = 'idx_parkings_user') = 0, CONCAT('ALTER TABLE parkings ADD INDEX idx_parkings_user (', 'user_id', ')'), 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
SET @s = IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'parkings' AND INDEX_NAME = 'idx_parkings_arrival') = 0, CONCAT('ALTER TABLE parkings ADD INDEX idx_parkings_arrival (', IF((SELECT DATA_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'parkings' AND COLUMN_NAME = 'arrival_dates') IN ('char','varchar','tinytext','text','mediumtext','longtext'), 'arrival_dates(10)', 'arrival_dates'), ')'), 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;
SET @s = IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'vehicles' AND INDEX_NAME = 'idx_vehicles_plate') = 0, CONCAT('ALTER TABLE vehicles ADD INDEX idx_vehicles_plate (', IF((SELECT DATA_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'vehicles' AND COLUMN_NAME = 'plate_number') IN ('char','varchar','tinytext','text','mediumtext','longtext'), 'plate_number(32)', 'plate_number'), ')'), 'SELECT 1');
PREPARE st FROM @s; EXECUTE st; DEALLOCATE PREPARE st;

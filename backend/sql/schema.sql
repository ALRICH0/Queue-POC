CREATE DATABASE IF NOT EXISTS campus_queue
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;
USE campus_queue;

CREATE TABLE IF NOT EXISTS students (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  school_id VARCHAR(40) NOT NULL UNIQUE,
  full_name VARCHAR(160) NOT NULL,
  email VARCHAR(254) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  profile_photo MEDIUMBLOB NULL,
  profile_photo_mime VARCHAR(32) NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS staff (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(60) NOT NULL UNIQUE,
  display_name VARCHAR(160) NOT NULL,
  email VARCHAR(254) NULL,
  password_hash VARCHAR(255) NOT NULL,
  profile_photo MEDIUMBLOB NULL,
  profile_photo_mime VARCHAR(32) NULL,
  role ENUM('cashier', 'admin') NOT NULL DEFAULT 'cashier',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS counters (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(80) NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS transaction_types (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  description VARCHAR(255) NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS counter_transaction_types (
  counter_id BIGINT UNSIGNED NOT NULL,
  transaction_type_id BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (counter_id, transaction_type_id),
  CONSTRAINT fk_counter_transaction_counter
    FOREIGN KEY (counter_id) REFERENCES counters(id) ON DELETE CASCADE,
  CONSTRAINT fk_counter_transaction_type
    FOREIGN KEY (transaction_type_id) REFERENCES transaction_types(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS app_settings (
  setting_key VARCHAR(64) NOT NULL PRIMARY KEY,
  setting_value VARCHAR(255) NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_capacity_rules (
  weekday TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  max_students INT UNSIGNED NOT NULL,
  is_open BOOLEAN NOT NULL DEFAULT TRUE,
  CHECK (weekday BETWEEN 0 AND 6)
);

CREATE TABLE IF NOT EXISTS queues (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  ticket_number VARCHAR(20) NOT NULL,
  student_id BIGINT UNSIGNED NOT NULL,
  transaction_type_id BIGINT UNSIGNED NOT NULL,
  scheduled_date DATE NOT NULL,
  status ENUM('waiting', 'serving', 'completed', 'cancelled', 'transferred') NOT NULL DEFAULT 'waiting',
  active_ticket_number VARCHAR(20) GENERATED ALWAYS AS (
    CASE WHEN status = 'cancelled' THEN NULL ELSE ticket_number END
  ) STORED,
  counter_id BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  served_at TIMESTAMP NULL,
  completed_at TIMESTAMP NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT uq_active_ticket_number UNIQUE (active_ticket_number),
  CONSTRAINT fk_queue_student FOREIGN KEY (student_id) REFERENCES students(id),
  CONSTRAINT fk_queue_type FOREIGN KEY (transaction_type_id) REFERENCES transaction_types(id),
  CONSTRAINT fk_queue_counter FOREIGN KEY (counter_id) REFERENCES counters(id),
  INDEX idx_queue_scheduled_status (scheduled_date, status),
  INDEX idx_queue_student (student_id, created_at)
);

CREATE TABLE IF NOT EXISTS queue_history_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  queue_id BIGINT UNSIGNED NOT NULL,
  staff_id BIGINT UNSIGNED NULL,
  action VARCHAR(40) NOT NULL,
  details JSON NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_history_queue FOREIGN KEY (queue_id) REFERENCES queues(id),
  CONSTRAINT fk_history_staff FOREIGN KEY (staff_id) REFERENCES staff(id),
  INDEX idx_history_created (created_at)
);

INSERT INTO transaction_types (name, description) VALUES
  ('Tuition Fee', 'Tuition payment and account questions'),
  ('Clearance', 'Student clearance processing'),
  ('Transcript Request', 'Request an official transcript'),
  ('Miscellaneous', 'Other finance office services')
ON DUPLICATE KEY UPDATE name = VALUES(name);

INSERT INTO daily_capacity_rules (weekday, max_students, is_open) VALUES
  (0, 0, FALSE), (1, 300, TRUE), (2, 250, TRUE), (3, 250, TRUE),
  (4, 250, TRUE), (5, 250, TRUE), (6, 0, FALSE)
ON DUPLICATE KEY UPDATE weekday = VALUES(weekday);

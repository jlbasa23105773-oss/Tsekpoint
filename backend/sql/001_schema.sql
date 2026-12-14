-- Tsekpoint Centralized Database Schema (MySQL 5.7+ / 8.0+)
-- Municipality of San Fabian Vehicle Violation Management System

CREATE DATABASE IF NOT EXISTS `tsekpoint_db`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE `tsekpoint_db`;

CREATE TABLE IF NOT EXISTS `users` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `username` VARCHAR(64) NOT NULL,
  `password_hash` VARCHAR(255) NOT NULL,
  `full_name` VARCHAR(120) NOT NULL,
  `role` ENUM('enforcer', 'police_admin', 'treasurer') NOT NULL,
  `badge_or_employee_no` VARCHAR(50) NULL,
  `device_id` VARCHAR(100) NULL,
  `device_public_key` TEXT NULL COMMENT 'PEM-encoded public key from Android Keystore for citation signature verification',
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_users_username` (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `violations_ref` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(40) NOT NULL,
  `violation_name` VARCHAR(160) NOT NULL,
  `fine_amount` DECIMAL(10,2) NOT NULL,
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_violations_code` (`code`),
  UNIQUE KEY `uq_violations_name` (`violation_name`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `citations` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `citation_uuid` CHAR(36) NOT NULL COMMENT 'Generated once on-device; guarantees idempotent sync',
  `ticket_number` VARCHAR(40) NOT NULL,
  `device_id` VARCHAR(100) NOT NULL,
  `enforcer_id` INT UNSIGNED NOT NULL,

  -- Extracted / verified driver & vehicle details (Thesis Table 2 fields)
  `violator_name` VARCHAR(150) NOT NULL,
  `address` VARCHAR(255) NOT NULL,
  `license_number` VARCHAR(60) NOT NULL,
  `plate_number` VARCHAR(40) NOT NULL,
  `date_of_birth` DATE NULL,
  `vehicle_type` VARCHAR(60) NOT NULL,
  `ocr_used` TINYINT(1) NOT NULL DEFAULT 0,

  -- Place & Time of Apprehension (Basis for Hotspot Analysis & Deadlines)
  `barangay` VARCHAR(100) NOT NULL,
  `place_details` VARCHAR(200) NULL,
  `latitude` DECIMAL(10,7) NULL,
  `longitude` DECIMAL(10,7) NULL,
  `apprehended_at_pst` VARCHAR(40) NOT NULL COMMENT 'Original ISO-8601 PST timestamp string signed on device',
  `apprehended_at_utc` DATETIME(3) NOT NULL,
  `server_received_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  -- Integrity & Review Flags
  `clock_drift_seconds` INT NOT NULL DEFAULT 0,
  `clock_drift_flagged` TINYINT(1) NOT NULL DEFAULT 0,
  `payload_signature` TEXT NULL,
  `signature_valid` TINYINT(1) NOT NULL DEFAULT 0,
  `review_status` ENUM('clean', 'flagged', 'resolved') NOT NULL DEFAULT 'clean',
  `flag_reason` VARCHAR(255) NULL,
  `reviewed_by` INT UNSIGNED NULL,
  `reviewed_at` DATETIME NULL,

  -- Digital signature of violator & fine totals
  `violator_signature_base64` LONGTEXT NULL,
  `total_fine` DECIMAL(10,2) NOT NULL DEFAULT 0.00,

  -- Payment Verification (Web-only by Municipal Treasurer's Office)
  `payment_status` ENUM('unpaid', 'paid', 'overdue_lto') NOT NULL DEFAULT 'unpaid',
  `due_at` DATETIME NOT NULL,
  `extended_due_at` DATETIME NULL,
  `official_receipt_no` VARCHAR(64) NULL,
  `paid_amount` DECIMAL(10,2) NULL,
  `paid_at` DATETIME NULL,
  `verified_by` INT UNSIGNED NULL,

  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_citations_uuid` (`citation_uuid`),
  UNIQUE KEY `uq_citations_ticket_number` (`ticket_number`),
  KEY `idx_citations_barangay` (`barangay`),
  KEY `idx_citations_apprehended` (`apprehended_at_utc`),
  KEY `idx_citations_payment` (`payment_status`, `due_at`),
  KEY `idx_citations_review` (`review_status`),
  KEY `idx_citations_license` (`license_number`),
  KEY `idx_citations_plate` (`plate_number`),
  CONSTRAINT `fk_citations_enforcer` FOREIGN KEY (`enforcer_id`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_citations_reviewed_by` FOREIGN KEY (`reviewed_by`) REFERENCES `users` (`id`),
  CONSTRAINT `fk_citations_verified_by` FOREIGN KEY (`verified_by`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `citation_items` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `citation_id` BIGINT UNSIGNED NOT NULL,
  `violation_id` INT UNSIGNED NOT NULL,
  `violation_name_snapshot` VARCHAR(160) NOT NULL,
  `fine_at_issuance` DECIMAL(10,2) NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_citation_items_citation` (`citation_id`),
  CONSTRAINT `fk_items_citation` FOREIGN KEY (`citation_id`) REFERENCES `citations` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_items_violation` FOREIGN KEY (`violation_id`) REFERENCES `violations_ref` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `audit_logs` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `citation_id` BIGINT UNSIGNED NOT NULL,
  `admin_id` INT UNSIGNED NOT NULL,
  `action_type` VARCHAR(40) NOT NULL DEFAULT 'UPDATE',
  `field_name` VARCHAR(80) NOT NULL,
  `old_value` TEXT NULL,
  `new_value` TEXT NULL,
  `reason` VARCHAR(255) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_audit_citation` (`citation_id`),
  CONSTRAINT `fk_audit_citation` FOREIGN KEY (`citation_id`) REFERENCES `citations` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_audit_admin` FOREIGN KEY (`admin_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

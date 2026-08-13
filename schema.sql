CREATE DATABASE IF NOT EXISTS `missed_call_ai`;
USE `missed_call_ai`;

CREATE TABLE IF NOT EXISTS `businesses` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(255) NOT NULL,
  `owner_phone` VARCHAR(25) NOT NULL,
  `business_phone` VARCHAR(25) DEFAULT NULL,
  `services` TEXT,
  `business_hours` TEXT,
  `service_area` TEXT,
  `emergency_policy` TEXT,
  `greeting_style` VARCHAR(255) DEFAULT NULL,
  `created_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  `needs_address` TINYINT(1) DEFAULT 0,
  `collect_urgency` TINYINT(1) DEFAULT 1,
  `ai_rules` TEXT,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `customers` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `business_id` INT DEFAULT NULL,
  `name` VARCHAR(255) DEFAULT NULL,
  `phone` VARCHAR(25) NOT NULL,
  `created_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  `opted_out` TINYINT(1) DEFAULT 0,
  `opted_out_at` TIMESTAMP NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `business_id` (`business_id`),
  CONSTRAINT `customers_ibfk_1` FOREIGN KEY (`business_id`) REFERENCES `businesses` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `conversations` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `customer_id` INT DEFAULT NULL,
  `status` VARCHAR(50) DEFAULT 'active',
  `ai_summary` TEXT,
  `created_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `customer_id` (`customer_id`),
  CONSTRAINT `conversations_ibfk_1` FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `messages` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `conversation_id` INT DEFAULT NULL,
  `sender` VARCHAR(20) DEFAULT NULL,
  `message` TEXT,
  `created_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `conversation_id` (`conversation_id`),
  CONSTRAINT `messages_ibfk_1` FOREIGN KEY (`conversation_id`) REFERENCES `conversations` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `leads` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `customer_id` INT DEFAULT NULL,
  `conversation_id` INT DEFAULT NULL,
  `name` VARCHAR(255) DEFAULT NULL,
  `phone` VARCHAR(25) DEFAULT NULL,
  `service_needed` TEXT,
  `urgency` VARCHAR(50) DEFAULT NULL,
  `appointment_time` VARCHAR(255) DEFAULT NULL,
  `summary` TEXT,
  `status` VARCHAR(50) DEFAULT NULL,
  `created_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  `address_or_service_area` VARCHAR(255) DEFAULT NULL,
  `is_urgent` TINYINT(1) DEFAULT 0,
  `is_complete` TINYINT(1) DEFAULT 0,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `prospects` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `business_id` INT DEFAULT NULL,
  `company_name` VARCHAR(255) NOT NULL,
  `contact_name` VARCHAR(255) DEFAULT NULL,
  `title` VARCHAR(255) DEFAULT NULL,
  `email` VARCHAR(255) DEFAULT NULL,
  `phone` VARCHAR(25) DEFAULT NULL,
  `website` VARCHAR(255) DEFAULT NULL,
  `source_url` VARCHAR(500) DEFAULT NULL,
  `industry` VARCHAR(255) DEFAULT NULL,
  `location` VARCHAR(255) DEFAULT NULL,
  `source` VARCHAR(255) DEFAULT NULL,
  `pain_points` TEXT,
  `notes` TEXT,
  `status` VARCHAR(50) DEFAULT 'Not Contacted',
  `fit_score` INT DEFAULT NULL,
  `score_reasoning` TEXT,
  `recommended_action` TEXT,
  `outreach_drafts` JSON DEFAULT NULL,
  `created_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `business_id` (`business_id`),
  KEY `status` (`status`),
  KEY `fit_score` (`fit_score`),
  CONSTRAINT `prospects_ibfk_1` FOREIGN KEY (`business_id`) REFERENCES `businesses` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `outreach_activity` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `prospect_id` INT NOT NULL,
  `activity_type` VARCHAR(50) NOT NULL,
  `direction` VARCHAR(20) DEFAULT NULL,
  `summary` TEXT,
  `body` TEXT,
  `metadata` JSON DEFAULT NULL,
  `created_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `prospect_id` (`prospect_id`),
  KEY `activity_type` (`activity_type`),
  KEY `created_at` (`created_at`),
  CONSTRAINT `outreach_activity_ibfk_1` FOREIGN KEY (`prospect_id`) REFERENCES `prospects` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `followups` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `prospect_id` INT NOT NULL,
  `due_at` DATETIME NOT NULL,
  `task` VARCHAR(255) NOT NULL,
  `status` VARCHAR(50) DEFAULT 'Open',
  `notes` TEXT,
  `created_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  `completed_at` DATETIME DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `prospect_id` (`prospect_id`),
  KEY `status` (`status`),
  KEY `due_at` (`due_at`),
  CONSTRAINT `followups_ibfk_1` FOREIGN KEY (`prospect_id`) REFERENCES `prospects` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `prospect_import_batches` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `source_type` VARCHAR(50) NOT NULL,
  `source_label` VARCHAR(255) DEFAULT NULL,
  `row_count` INT DEFAULT 0,
  `imported_count` INT DEFAULT 0,
  `skipped_duplicate_count` INT DEFAULT 0,
  `invalid_count` INT DEFAULT 0,
  `created_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `source_type` (`source_type`),
  KEY `created_at` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `prospect_import_rows` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `batch_id` INT NOT NULL,
  `row_number` INT NOT NULL,
  `raw_row_json` JSON DEFAULT NULL,
  `normalized_prospect_json` JSON DEFAULT NULL,
  `result_status` VARCHAR(50) NOT NULL,
  `duplicate_match_reason` VARCHAR(255) DEFAULT NULL,
  `error_message` TEXT,
  `linked_prospect_id` INT DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `batch_id` (`batch_id`),
  KEY `result_status` (`result_status`),
  KEY `linked_prospect_id` (`linked_prospect_id`),
  CONSTRAINT `prospect_import_rows_ibfk_1` FOREIGN KEY (`batch_id`) REFERENCES `prospect_import_batches` (`id`),
  CONSTRAINT `prospect_import_rows_ibfk_2` FOREIGN KEY (`linked_prospect_id`) REFERENCES `prospects` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `usage_events` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `business_id` INT NOT NULL,
  `customer_id` INT DEFAULT NULL,
  `conversation_id` INT DEFAULT NULL,
  `lead_id` INT DEFAULT NULL,
  `event_type` VARCHAR(100) NOT NULL,
  `provider` VARCHAR(50) DEFAULT NULL,
  `units` DECIMAL(10, 2) DEFAULT 1.00,
  `estimated_cost` DECIMAL(10, 4) DEFAULT 0.0000,
  `metadata` JSON DEFAULT NULL,
  `created_at` TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `sessions` (
  `session_id` VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
  `expires` INT UNSIGNED NOT NULL,
  `data` MEDIUMTEXT COLLATE utf8mb4_bin,
  PRIMARY KEY (`session_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

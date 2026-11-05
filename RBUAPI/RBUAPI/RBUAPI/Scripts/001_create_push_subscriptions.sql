-- CRHRBU Web Push (VAPID) subscriptions
-- รองรับ 1 ผู้ใช้ มีหลายอุปกรณ์: Unique (user_id, endpoint)
-- รันบน MySQL ของโปรเจกต์เดิม (เช่น cr_blood_db)

CREATE TABLE IF NOT EXISTS `push_subscriptions` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `user_id` INT NOT NULL,
  `endpoint` TEXT NOT NULL,
  `p256dh` VARCHAR(255) NOT NULL,
  `auth` VARCHAR(255) NOT NULL,
  `device_info` VARCHAR(255) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_push_subscriptions_user_endpoint` (`user_id`, `endpoint`(512)),
  KEY `idx_push_subscriptions_user_id` (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

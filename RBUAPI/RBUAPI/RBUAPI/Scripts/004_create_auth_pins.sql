-- CRHRBU: PIN 6 หลักสำหรับการเข้าสู่ระบบขั้นที่ 2 + ตัวนับรหัสผิด + ประวัติการเข้าสู่ระบบ
-- วันที่: 2026-12-21 (21/12/2569) — เวอร์ชัน 1.3.7
-- รันบน MySQL ของโปรเจกต์ (cr_blood_db) โดยผู้ดูแลระบบ
-- * สคริปต์นี้ "เพิ่มตารางใหม่" เท่านั้น ไม่ ALTER / DROP ตารางเดิม
-- * รันซ้ำได้ (CREATE TABLE IF NOT EXISTS)
-- * ถ้ายังไม่ได้รัน: ล็อกอินด้วย Username + Password ยังใช้ได้ตามปกติ
--   (ตัวนับรหัสผิดเก็บในหน่วยความจำของ API ชั่วคราว) แต่ตั้ง/ใช้ PIN ไม่ได้ และไม่มีประวัติการเข้าสู่ระบบ
-- * แนะนำ: backup ฐานข้อมูล และทดสอบบน dev ก่อนรันบน production

CREATE TABLE IF NOT EXISTS `auth_user_pins` (
  `user_id` INT NOT NULL COMMENT 'users.id (1:1)',
  `pin_hash` VARCHAR(255) COLLATE utf8mb4_unicode_ci NULL COMMENT 'PBKDF2-SHA256 ของ PIN 6 หลัก (NULL = ไม่ได้ตั้ง PIN แต่มีแถวไว้นับรหัสผิด)',
  `failed_count` INT NOT NULL DEFAULT 0 COMMENT 'จำนวนครั้งที่ใส่รหัสผ่าน/PIN ผิดติดกัน (ใช้ร่วมกัน)',
  `locked_until` DATETIME NULL COMMENT 'UTC: ล็อกขั้นที่ 2 ถึงเวลานี้',
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`user_id`),
  CONSTRAINT `fk_auth_user_pins_user`
    FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `auth_login_audit` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `user_id` INT NULL COMMENT 'users.id (NULL = ระบุผู้ใช้ไม่ได้)',
  `step1_method` VARCHAR(20) COLLATE utf8mb4_unicode_ci NULL COMMENT 'Provider / MyMOPH / ThaiD / LOCAL-DEV',
  `step2_method` VARCHAR(20) COLLATE utf8mb4_unicode_ci NULL COMMENT 'Password / PIN / PIN-SET / PIN-REMOVE / PIN-RESET',
  `success` TINYINT(1) NOT NULL DEFAULT 0,
  `reason` VARCHAR(100) COLLATE utf8mb4_unicode_ci NULL,
  `ip` VARCHAR(64) COLLATE utf8mb4_unicode_ci NULL,
  `user_agent` VARCHAR(255) COLLATE utf8mb4_unicode_ci NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT 'UTC',
  PRIMARY KEY (`id`),
  KEY `ix_auth_login_audit_user_created` (`user_id`, `created_at`),
  KEY `ix_auth_login_audit_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

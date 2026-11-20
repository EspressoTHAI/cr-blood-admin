-- CRHRBU: แหล่งที่มาของโลหิต (Blood Sources) + ประวัติการเปลี่ยนยอดคลังแบบนับจำนวน
-- วันที่: 2026-11-20
-- รันบน MySQL ของโปรเจกต์ (cr_blood_db) โดยผู้ดูแลระบบ
-- * สคริปต์นี้ "เพิ่มตารางใหม่" เท่านั้น ไม่ ALTER / DROP ตารางเดิม
-- * รันซ้ำได้ (CREATE TABLE IF NOT EXISTS / INSERT IGNORE)
-- * แนะนำ: backup ฐานข้อมูล และทดสอบบน dev ก่อนรันบน production

-- ------------------------------------------------------------------
-- 1) ทะเบียนแหล่งที่มาของโลหิต (Master) — เพิ่ม/แก้ไขได้เฉพาะ HUB_ADMIN
--    code ต้องตรงกับค่าในคอลัมน์ source ของ bloodunits / hospital_blood_stocks (varchar(20))
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `blood_sources` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `name_th` VARCHAR(150) COLLATE utf8mb4_unicode_ci NOT NULL,
  `source_type` VARCHAR(30) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'OTHER'
    COMMENT 'HUB, RED_CROSS, UNIVERSITY, PRIVATE, GOVERNMENT, OTHER_PROVINCE, OTHER',
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_by` INT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_blood_sources_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------
-- 2) แหล่งที่แต่ละโรงพยาบาลเลือกให้แสดง (เจ้าหน้าที่ของโรงพยาบาลเลือกเอง)
--    ถ้าโรงพยาบาลยังไม่เคยเลือก ระบบจะแสดงค่าเริ่มต้น CENTER + RED_CROSS
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `hospital_blood_sources` (
  `id` INT NOT NULL AUTO_INCREMENT,
  `hospital_id` INT NOT NULL,
  `source_code` VARCHAR(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `created_by` INT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hospital_blood_sources` (`hospital_id`, `source_code`),
  KEY `idx_hospital_blood_sources_hospital` (`hospital_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------
-- 3) ประวัติการเปลี่ยนยอดคลังแบบนับจำนวน (เลือดที่ไม่มีหมายเลขถุง)
--    บันทึกจาก inventory/quick-add (QUICK_ADD) และ inventory/update-quantity (ADJUST)
-- ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `hospital_stock_movements` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `hospital_id` INT NOT NULL,
  `product_type` VARCHAR(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `blood_group` VARCHAR(10) COLLATE utf8mb4_unicode_ci NOT NULL,
  `source` VARCHAR(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `qty_before` INT NOT NULL,
  `qty_after` INT NOT NULL,
  `delta` INT NOT NULL,
  `action` VARCHAR(30) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'QUICK_ADD, ADJUST',
  `user_id` INT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_stock_movements_created` (`created_at`),
  KEY `idx_stock_movements_hospital_created` (`hospital_id`, `created_at`),
  KEY `idx_stock_movements_source_created` (`source`, `created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------
-- 4) ข้อมูลตั้งต้น
-- ------------------------------------------------------------------
INSERT IGNORE INTO `blood_sources` (`code`, `name_th`, `source_type`) VALUES
  ('CENTER', 'โรงพยาบาลศูนย์', 'HUB'),
  ('RED_CROSS', 'สภากาชาดไทย', 'RED_CROSS'),
  ('UNIV_HOSPITAL', 'โรงพยาบาลมหาวิทยาลัย', 'UNIVERSITY'),
  ('PRIVATE_HOSPITAL', 'โรงพยาบาลเอกชน', 'PRIVATE');

-- นำ source อื่นที่มีใช้อยู่แล้วใน DB เข้าทะเบียน (ชื่อไทยใช้รหัสไปก่อน ให้ HUB_ADMIN แก้ภายหลัง)
INSERT IGNORE INTO `blood_sources` (`code`, `name_th`, `source_type`)
SELECT DISTINCT UPPER(TRIM(s.source)), UPPER(TRIM(s.source)), 'OTHER'
FROM (
  SELECT `source` FROM `hospital_blood_stocks`
  UNION
  SELECT `source` FROM `bloodunits`
) s
WHERE s.source IS NOT NULL AND TRIM(s.source) <> '';

-- ------------------------------------------------------------------
-- ย้อนกลับ (Rollback) — ใช้เฉพาะกรณีต้องการยกเลิกฟีเจอร์นี้ทั้งหมด
-- ระบบเดิมยังทำงานได้ตามปกติหลังลบ (ฝั่งหน้าบ้าน/หลังบ้านมี fallback)
-- DROP TABLE IF EXISTS `hospital_stock_movements`;
-- DROP TABLE IF EXISTS `hospital_blood_sources`;
-- DROP TABLE IF EXISTS `blood_sources`;
-- ------------------------------------------------------------------

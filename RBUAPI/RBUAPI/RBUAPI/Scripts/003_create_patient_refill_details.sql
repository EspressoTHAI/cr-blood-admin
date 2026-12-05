-- CRHRBU: ข้อมูลเพิ่มเติมของรายการส่งต่อผู้ป่วยเติมเลือด (Patient Refill)
-- วันที่: 2026-12-05
-- รันบน MySQL ของโปรเจกต์ (cr_blood_db) โดยผู้ดูแลระบบ
-- * สคริปต์นี้ "เพิ่มตารางใหม่" เท่านั้น ไม่ ALTER / DROP ตาราง patientrefills เดิม
-- * รันซ้ำได้ (CREATE TABLE IF NOT EXISTS)
-- * ถ้ายังไม่ได้รัน ระบบยังใช้งานได้ตามเดิม แต่จะไม่มีช่องเบอร์โทรผู้ป่วยและวันที่ รพ.ปลายทางจะมารับเลือด
-- * แนะนำ: backup ฐานข้อมูล และทดสอบบน dev ก่อนรันบน production

CREATE TABLE IF NOT EXISTS `patient_refill_details` (
  `refill_id` INT NOT NULL COMMENT 'patientrefills.id (1:1)',
  `patient_phone` VARCHAR(20) COLLATE utf8mb4_unicode_ci NULL COMMENT 'เบอร์โทรผู้ป่วย (ตัวเลขเท่านั้น)',
  `planned_pickup_date` DATE NULL COMMENT 'วันที่ รพ.ปลายทางแจ้งว่าจะมารับเลือดที่ HUB',
  `pickup_out_of_range` TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 = วันที่รับอยู่นอกช่วง pickup_start_date - pickup_end_date (ต้องเลื่อนนัดผู้ป่วย)',
  `acknowledged_by_user_id` INT NULL,
  `acknowledged_by_name` VARCHAR(150) COLLATE utf8mb4_unicode_ci NULL,
  `acknowledged_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NULL DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`refill_id`),
  CONSTRAINT `fk_patient_refill_details_refill`
    FOREIGN KEY (`refill_id`) REFERENCES `patientrefills` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

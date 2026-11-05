CREATE DATABASE  IF NOT EXISTS `cr_blood_db` /*!40100 DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci */ /*!80016 DEFAULT ENCRYPTION='N' */;
USE `cr_blood_db`;
-- MySQL dump 10.13  Distrib 8.0.45, for Win64 (x86_64)
--
-- Host: localhost    Database: cr_blood_db
-- ------------------------------------------------------
-- Server version	8.0.45

/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!50503 SET NAMES utf8 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*!40111 SET @OLD_SQL_NOTES=@@SQL_NOTES, SQL_NOTES=0 */;

--
-- Table structure for table `blood_request_donors`
--

DROP TABLE IF EXISTS `blood_request_donors`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `blood_request_donors` (
  `id` int NOT NULL AUTO_INCREMENT,
  `blood_request_id` int NOT NULL,
  `relative_name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `relationship` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `telephone` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `donation_date` datetime DEFAULT NULL,
  `donation_bag_number` varchar(100) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `donation_hospital_id` int DEFAULT NULL,
  `status` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT 'Waiting',
  `remark` text CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_request` (`blood_request_id`),
  KEY `idx_status` (`status`),
  CONSTRAINT `fk_donor_request` FOREIGN KEY (`blood_request_id`) REFERENCES `bloodrequests` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `blood_request_logs`
--

DROP TABLE IF EXISTS `blood_request_logs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `blood_request_logs` (
  `id` int NOT NULL AUTO_INCREMENT,
  `request_id` int NOT NULL,
  `user_id` int NOT NULL,
  `hospital_id` int NOT NULL,
  `action` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `old_status` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `new_status` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `reason` text COLLATE utf8mb4_unicode_ci,
  `ip_address` varchar(45) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=18 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `blood_request_read_logs`
--

DROP TABLE IF EXISTS `blood_request_read_logs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `blood_request_read_logs` (
  `id` int NOT NULL AUTO_INCREMENT,
  `request_id` int NOT NULL,
  `user_id` int NOT NULL,
  `hospital_id` int NOT NULL,
  `read_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_request_user` (`request_id`,`user_id`)
) ENGINE=InnoDB AUTO_INCREMENT=15 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `blood_unit_patient_assignments`
--

DROP TABLE IF EXISTS `blood_unit_patient_assignments`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `blood_unit_patient_assignments` (
  `id` int NOT NULL AUTO_INCREMENT,
  `blood_unit_id` int NOT NULL,
  `blood_request_id` int DEFAULT NULL,
  `hn` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `patient_name` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `diagnosis` text COLLATE utf8mb4_unicode_ci,
  `hb_level` decimal(4,1) DEFAULT NULL COMMENT 'ระดับ Hb (g/dL)',
  `hct_level` decimal(4,1) DEFAULT NULL COMMENT 'ระดับ Hct (%)',
  `assigned_by` int NOT NULL,
  `assigned_at` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_blood_unit_assignment` (`blood_unit_id`),
  KEY `fk_assignment_blood_request` (`blood_request_id`),
  CONSTRAINT `fk_assignment_blood_request` FOREIGN KEY (`blood_request_id`) REFERENCES `bloodrequests` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_assignment_blood_unit` FOREIGN KEY (`blood_unit_id`) REFERENCES `bloodunits` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `bloodexchangeposts`
--

DROP TABLE IF EXISTS `bloodexchangeposts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `bloodexchangeposts` (
  `Id` int NOT NULL AUTO_INCREMENT,
  `PostType` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL,
  `BloodGroup` varchar(5) COLLATE utf8mb4_unicode_ci NOT NULL,
  `BagNumber` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `SourceHospitalId` int NOT NULL,
  `TargetHospitalId` int DEFAULT NULL,
  `Status` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT 'OPEN',
  `UrgencyLevel` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT 'NORMAL',
  `Note` text COLLATE utf8mb4_unicode_ci,
  `CreatedAt` datetime DEFAULT CURRENT_TIMESTAMP,
  `MatchedAt` datetime DEFAULT NULL,
  PRIMARY KEY (`Id`)
) ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `bloodproducts`
--

DROP TABLE IF EXISTS `bloodproducts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `bloodproducts` (
  `product_id` int NOT NULL AUTO_INCREMENT,
  `product_code` varchar(10) COLLATE utf8mb4_unicode_ci NOT NULL,
  `product_name` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `is_active` tinyint(1) DEFAULT '1',
  PRIMARY KEY (`product_id`),
  UNIQUE KEY `product_code` (`product_code`)
) ENGINE=InnoDB AUTO_INCREMENT=5 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `bloodrequests`
--

DROP TABLE IF EXISTS `bloodrequests`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `bloodrequests` (
  `id` int NOT NULL AUTO_INCREMENT,
  `requesting_hospital_id` int NOT NULL,
  `patient_name` varchar(200) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `diagnosis` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `hb_level` decimal(4,1) DEFAULT NULL,
  `hct_level` decimal(4,1) DEFAULT NULL,
  `urgency` enum('Normal','Emergency') COLLATE utf8mb4_unicode_ci DEFAULT 'Normal',
  `donor_relative_name` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `donation_date` datetime DEFAULT NULL,
  `donation_bag_number` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `blood_type` enum('O','A','B','AB') COLLATE utf8mb4_unicode_ci NOT NULL,
  `product_code` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `amount` int NOT NULL,
  `Status` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `pickup_deadline` datetime DEFAULT NULL,
  `rejection_reason` text COLLATE utf8mb4_unicode_ci,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `request_type` enum('Patient','Stock') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'Patient',
  `request_reason` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `allergy_history` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `acknowledged_date` datetime DEFAULT NULL,
  `acknowledged_by` int DEFAULT NULL,
  `cancel_reason` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `cancelled_date` datetime DEFAULT NULL,
  `approved_quantity` int NOT NULL DEFAULT '0',
  `outstanding_quantity` int NOT NULL DEFAULT '0',
  `outstanding_remark` text COLLATE utf8mb4_unicode_ci,
  `pickup_date` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `requesting_hospital_id` (`requesting_hospital_id`),
  CONSTRAINT `bloodrequests_ibfk_1` FOREIGN KEY (`requesting_hospital_id`) REFERENCES `hospitals` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=6 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `bloodunithistories`
--

DROP TABLE IF EXISTS `bloodunithistories`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `bloodunithistories` (
  `Id` int NOT NULL AUTO_INCREMENT,
  `BloodUnitId` int NOT NULL,
  `BagNumber` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `LocationId` int NOT NULL,
  `UserId` int DEFAULT NULL,
  `ActionType` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'Import, Approve, Receive, Transfuse',
  `OldStatus` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `NewStatus` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `PatientId` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `Remarks` text COLLATE utf8mb4_unicode_ci,
  `CreatedAt` datetime DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`Id`),
  KEY `BloodUnitId` (`BloodUnitId`),
  KEY `LocationId` (`LocationId`),
  CONSTRAINT `bloodunithistories_ibfk_1` FOREIGN KEY (`BloodUnitId`) REFERENCES `bloodunits` (`id`) ON DELETE CASCADE,
  CONSTRAINT `bloodunithistories_ibfk_2` FOREIGN KEY (`LocationId`) REFERENCES `hospitals` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB AUTO_INCREMENT=23 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `bloodunits`
--

DROP TABLE IF EXISTS `bloodunits`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `bloodunits` (
  `id` int NOT NULL AUTO_INCREMENT,
  `bag_number` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `blood_type` enum('O','A','B','AB') COLLATE utf8mb4_unicode_ci NOT NULL,
  `rh_factor` varchar(5) COLLATE utf8mb4_unicode_ci DEFAULT '+',
  `product_code` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `expiry_date` date NOT NULL,
  `Status` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `hospital_id` int NOT NULL,
  `date_dispatched` datetime DEFAULT NULL,
  `blood_request_id` int DEFAULT NULL,
  `source` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'CENTER',
  PRIMARY KEY (`id`),
  UNIQUE KEY `bag_number` (`bag_number`),
  KEY `fk_bloodunits_hospital` (`hospital_id`),
  KEY `fk_bloodunits_request` (`blood_request_id`),
  CONSTRAINT `bloodunits_ibfk_1` FOREIGN KEY (`hospital_id`) REFERENCES `hospitals` (`id`),
  CONSTRAINT `fk_bloodunits_hospital` FOREIGN KEY (`hospital_id`) REFERENCES `hospitals` (`id`),
  CONSTRAINT `fk_bloodunits_request` FOREIGN KEY (`blood_request_id`) REFERENCES `bloodrequests` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB AUTO_INCREMENT=10 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `hospital_blood_stocks`
--

DROP TABLE IF EXISTS `hospital_blood_stocks`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `hospital_blood_stocks` (
  `id` int NOT NULL AUTO_INCREMENT,
  `hospital_id` int NOT NULL,
  `product_type` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'เช่น PRC, FFP',
  `blood_group` varchar(10) COLLATE utf8mb4_unicode_ci NOT NULL COMMENT 'เช่น O, A, B, AB',
  `source` varchar(20) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'CENTER',
  `quantity` int NOT NULL DEFAULT '0' COMMENT 'จำนวนถุงปัจจุบัน',
  `last_updated` datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_hospital_product_group_source` (`hospital_id`,`product_type`,`blood_group`,`source`)
) ENGINE=InnoDB AUTO_INCREMENT=71 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `hospital_min_stocks`
--

DROP TABLE IF EXISTS `hospital_min_stocks`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `hospital_min_stocks` (
  `id` int NOT NULL AUTO_INCREMENT,
  `hospital_id` int NOT NULL,
  `product_code` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `min_o` int DEFAULT '0',
  `limit_o` int NOT NULL DEFAULT '0',
  `min_a` int DEFAULT '0',
  `limit_a` int NOT NULL DEFAULT '0',
  `min_b` int DEFAULT '0',
  `limit_b` int NOT NULL DEFAULT '0',
  `min_ab` int DEFAULT '0',
  `limit_ab` int NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  KEY `hospital_id` (`hospital_id`),
  CONSTRAINT `hospital_min_stocks_ibfk_1` FOREIGN KEY (`hospital_id`) REFERENCES `hospitals` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=23 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `hospitals`
--

DROP TABLE IF EXISTS `hospitals`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `hospitals` (
  `id` int NOT NULL AUTO_INCREMENT,
  `name` varchar(150) COLLATE utf8mb4_unicode_ci NOT NULL,
  `type` enum('HUB','COMMUNITY','NODE') COLLATE utf8mb4_unicode_ci NOT NULL,
  `min_stock_o` int DEFAULT '10',
  `min_stock_a` int DEFAULT '10',
  `min_stock_b` int DEFAULT '10',
  `min_stock_ab` int DEFAULT '5',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=6 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `notifications`
--

DROP TABLE IF EXISTS `notifications`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `notifications` (
  `id` int NOT NULL AUTO_INCREMENT,
  `user_id` int NOT NULL,
  `title` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `message` text COLLATE utf8mb4_unicode_ci,
  `type` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `reference_type` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `reference_id` int DEFAULT NULL,
  `is_read` tinyint(1) DEFAULT '0',
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `read_at` datetime DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `user_id` (`user_id`),
  KEY `is_read` (`is_read`),
  KEY `reference_type` (`reference_type`),
  KEY `reference_id` (`reference_id`)
) ENGINE=InnoDB AUTO_INCREMENT=20 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `patientrefills`
--

DROP TABLE IF EXISTS `patientrefills`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `patientrefills` (
  `id` int NOT NULL AUTO_INCREMENT,
  `refill_number` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `patient_id_card` varchar(13) COLLATE utf8mb4_unicode_ci NOT NULL,
  `patient_name` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `hn` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `blood_type` varchar(10) COLLATE utf8mb4_unicode_ci NOT NULL,
  `product_code` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `amount` int NOT NULL,
  `bag_numbers` varchar(555) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `destination_hospital_id` int NOT NULL,
  `appointment_date` date NOT NULL,
  `pickup_start_date` date NOT NULL,
  `pickup_end_date` date NOT NULL,
  `status` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT 'Pending',
  `DispensedDate` datetime DEFAULT NULL,
  `DispensedBy` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `TransfusedDate` datetime DEFAULT NULL,
  `TransfusedBy` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime DEFAULT CURRENT_TIMESTAMP,
  `created_by` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=2 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `request_status_logs`
--

DROP TABLE IF EXISTS `request_status_logs`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `request_status_logs` (
  `id` int NOT NULL AUTO_INCREMENT,
  `request_id` int NOT NULL,
  `status` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `description` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `action_by_user_id` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `action_by_name` varchar(200) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_request` (`request_id`),
  CONSTRAINT `fk_request_logs` FOREIGN KEY (`request_id`) REFERENCES `bloodrequests` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB AUTO_INCREMENT=27 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;

--
-- Table structure for table `users`
--

DROP TABLE IF EXISTS `users`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!50503 SET character_set_client = utf8mb4 */;
CREATE TABLE `users` (
  `id` int NOT NULL AUTO_INCREMENT,
  `username` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `national_id` varchar(13) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `password_hash` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `first_name` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_name` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `role` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `hospital_id` int DEFAULT NULL,
  `created_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `hidden_hospital_ids` text COLLATE utf8mb4_unicode_ci,
  `HiddenProductNames` text COLLATE utf8mb4_unicode_ci,
  `one_id` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `IsReceiveAlert` tinyint(1) DEFAULT NULL,
  `is_receive_alert` tinyint(1) NOT NULL DEFAULT '1',
  `provider_id` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `provider_account_id` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `provider_hash_cid` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `auth_provider` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `approval_status` varchar(30) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'Approved',
  `provider_position` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `provider_email` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `provider_hcode` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `username` (`username`),
  UNIQUE KEY `ux_users_national_id` (`national_id`),
  UNIQUE KEY `uq_users_provider_id` (`provider_id`),
  KEY `fk_users_hospital` (`hospital_id`),
  KEY `idx_users_provider_account_id` (`provider_account_id`),
  KEY `idx_users_approval_status` (`approval_status`),
  CONSTRAINT `fk_users_hospital` FOREIGN KEY (`hospital_id`) REFERENCES `hospitals` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `users_ibfk_1` FOREIGN KEY (`hospital_id`) REFERENCES `hospitals` (`id`)
) ENGINE=InnoDB AUTO_INCREMENT=8 DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*!40111 SET SQL_NOTES=@OLD_SQL_NOTES */;

-- Dump completed on 2026-09-03 12:51:23

-- =========================================================
-- NoteCloud - Skema Database
-- Jalankan di VM Database Server:
--   sudo mysql < schema.sql
-- =========================================================

CREATE DATABASE IF NOT EXISTS notecloud_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE notecloud_db;

CREATE TABLE IF NOT EXISTS items (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  title       VARCHAR(255) NOT NULL,
  category    VARCHAR(100) NOT NULL DEFAULT 'Umum',
  status      ENUM('Pending', 'Selesai') NOT NULL DEFAULT 'Pending',
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  INDEX idx_status (status)
) ENGINE=InnoDB;

-- Data dummy awal
INSERT INTO items (title, category, status) VALUES
  ('Konfigurasi Load Balancer Nginx', 'Tugas', 'Pending'),
  ('Laptop Server Lab - Dell Latitude', 'Inventaris', 'Selesai');

-- =========================================================
-- (OPSIONAL tapi PENTING) User MySQL untuk akses remote dari Web Server.
-- Ganti '10.0.0.%' dengan subnet private VM Web Server Anda
-- (atau IP spesifik, misal '10.0.0.11').
-- Hapus tanda komentar "-- " di 3 baris di bawah ini sebelum menjalankan.
-- =========================================================
-- CREATE USER IF NOT EXISTS 'notecloud_user'@'10.0.0.%' IDENTIFIED BY 'GantiDenganPasswordKuat123!';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON notecloud_db.* TO 'notecloud_user'@'10.0.0.%';
-- FLUSH PRIVILEGES;

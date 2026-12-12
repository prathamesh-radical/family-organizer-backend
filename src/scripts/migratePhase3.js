const mysql = require('mysql2/promise');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

async function columnExists(connection, table, column) {
  const [rows] = await connection.query(
    `SELECT COUNT(*) AS count
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [process.env.DB_NAME || 'famly_db', table, column]
  );
  return rows[0].count > 0;
}

async function addColumn(connection, table, column, definition) {
  if (await columnExists(connection, table, column)) {
    console.log(`skip ${table}.${column}`);
    return;
  }
  await connection.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  console.log(`added ${table}.${column}`);
}

async function migrate() {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'famly_db',
    multipleStatements: true,
  });

  await addColumn(connection, 'notes', 'voice_url', 'VARCHAR(500) NULL');
  await addColumn(connection, 'notes', 'voice_duration_sec', 'INT NULL');
  await addColumn(connection, 'tasks', 'photo_url', 'VARCHAR(500) NULL');
  await addColumn(connection, 'tasks', 'source', `ENUM('manual','ai','photo','voice','calendar') DEFAULT 'manual'`);
  await addColumn(connection, 'families', 'ai_enabled', 'TINYINT(1) DEFAULT 1');
  await addColumn(connection, 'families', 'google_calendar_sync', `ENUM('off','read','two_way') DEFAULT 'off'`);
  await addColumn(connection, 'users', 'preferred_locale', `VARCHAR(10) DEFAULT 'en'`);

  await connection.query(`
    CREATE TABLE IF NOT EXISTS calendar_connections (
      id INT AUTO_INCREMENT PRIMARY KEY,
      family_id INT NOT NULL,
      user_id INT NOT NULL,
      provider ENUM('google','ics') DEFAULT 'google',
      account_email VARCHAR(150) NULL,
      access_token TEXT NULL,
      refresh_token TEXT NULL,
      sync_mode ENUM('read','two_way') DEFAULT 'read',
      last_synced_at DATETIME NULL,
      status ENUM('connected','disconnected','error') DEFAULT 'disconnected',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  await connection.query(`
    CREATE TABLE IF NOT EXISTS ai_plans (
      id INT AUTO_INCREMENT PRIMARY KEY,
      family_id INT NOT NULL,
      created_by INT NOT NULL,
      week_start DATE NOT NULL,
      plan_json JSON NOT NULL,
      status ENUM('draft','applied','dismissed') DEFAULT 'draft',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  await connection.query(`
    CREATE TABLE IF NOT EXISTS media_assets (
      id INT AUTO_INCREMENT PRIMARY KEY,
      family_id INT NOT NULL,
      user_id INT NOT NULL,
      media_type ENUM('voice','photo') NOT NULL,
      file_url VARCHAR(500) NOT NULL,
      mime_type VARCHAR(100) NULL,
      meta_json JSON NULL,
      related_type VARCHAR(40) NULL,
      related_id INT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  await connection.query(`
    CREATE TABLE IF NOT EXISTS meal_plans (
      id INT AUTO_INCREMENT PRIMARY KEY,
      family_id INT NOT NULL,
      plan_date DATE NOT NULL,
      meal_type ENUM('breakfast','lunch','dinner','snack') DEFAULT 'dinner',
      title VARCHAR(180) NOT NULL,
      notes TEXT NULL,
      created_by INT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uniq_meal (family_id, plan_date, meal_type),
      FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  await connection.end();
  console.log('Phase 3 migration complete');
}

migrate().catch((error) => {
  console.error('Phase 3 migration failed:', error.message);
  process.exit(1);
});

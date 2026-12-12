const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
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

  await addColumn(connection, 'users', 'language', `VARCHAR(10) DEFAULT 'en'`);
  await addColumn(connection, 'users', 'theme', `VARCHAR(10) DEFAULT 'system'`);
  await addColumn(connection, 'users', 'timezone', `VARCHAR(64) DEFAULT 'Asia/Kolkata'`);

  await addColumn(connection, 'families', 'kid_approval_required', `TINYINT(1) DEFAULT 1`);
  await addColumn(connection, 'families', 'show_contribution', `ENUM('everyone','admins') DEFAULT 'everyone'`);
  await addColumn(connection, 'families', 'team_goal_weekly', `INT DEFAULT 20`);
  await addColumn(connection, 'families', 'leaderboard_enabled', `TINYINT(1) DEFAULT 0`);
  await addColumn(connection, 'families', 'default_reminder_minutes', `INT DEFAULT 60`);

  await addColumn(connection, 'family_members', 'stars', `INT DEFAULT 0`);
  await addColumn(connection, 'family_members', 'weekly_stars', `INT DEFAULT 0`);

  await addColumn(connection, 'upcoming_events', 'location', `VARCHAR(255) NULL`);
  await addColumn(connection, 'upcoming_events', 'reminder_minutes', `INT DEFAULT 60`);
  await addColumn(connection, 'upcoming_events', 'repeat_type', `ENUM('none','weekly','monthly','yearly') DEFAULT 'none'`);
  await addColumn(connection, 'upcoming_events', 'event_type', `ENUM('event','birthday','anniversary','school') DEFAULT 'event'`);
  await addColumn(connection, 'upcoming_events', 'participants', `JSON NULL`);

  await addColumn(connection, 'tasks', 'approval_status', `ENUM('none','pending_approval','approved','rejected') DEFAULT 'none'`);
  await addColumn(connection, 'tasks', 'decline_reason', `VARCHAR(255) NULL`);
  await addColumn(connection, 'tasks', 'swap_requested_to', `INT NULL`);
  await addColumn(connection, 'tasks', 'swap_status', `ENUM('none','pending','accepted','declined') DEFAULT 'none'`);

  await connection.query(`
    CREATE TABLE IF NOT EXISTS kid_rewards (
      id INT AUTO_INCREMENT PRIMARY KEY,
      family_id INT NOT NULL,
      title VARCHAR(150) NOT NULL,
      stars_required INT NOT NULL DEFAULT 50,
      is_active TINYINT(1) DEFAULT 1,
      created_by INT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE,
      FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  await connection.query(`
    CREATE TABLE IF NOT EXISTS star_ledger (
      id INT AUTO_INCREMENT PRIMARY KEY,
      family_id INT NOT NULL,
      user_id INT NOT NULL,
      task_id INT NULL,
      stars INT NOT NULL,
      reason VARCHAR(255) NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);

  await connection.query(`
    CREATE TABLE IF NOT EXISTS task_actions (
      id INT AUTO_INCREMENT PRIMARY KEY,
      task_id INT NOT NULL,
      family_id INT NOT NULL,
      from_user_id INT NOT NULL,
      to_user_id INT NULL,
      action_type ENUM('reassign','swap_request','swap_accept','swap_decline','decline_task','approve_kid') NOT NULL,
      note VARCHAR(255) NULL,
      status ENUM('pending','done','cancelled') DEFAULT 'done',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
      FOREIGN KEY (family_id) REFERENCES families(id) ON DELETE CASCADE,
      FOREIGN KEY (from_user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (to_user_id) REFERENCES users(id) ON DELETE SET NULL
    )
  `);

  await connection.end();
  console.log('Phase 2 migration complete');
}

migrate().catch((error) => {
  console.error('Phase 2 migration failed:', error.message);
  process.exit(1);
});

const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

async function migrate() {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'famly_db',
    multipleStatements: true,
  });

  // No FK: users table may be MyISAM in existing installs.
  await connection.query(`
    CREATE TABLE IF NOT EXISTS device_tokens (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      token VARCHAR(191) NOT NULL,
      platform VARCHAR(20) NOT NULL DEFAULT 'android',
      provider VARCHAR(20) NOT NULL DEFAULT 'local',
      device_id VARCHAR(120) NULL,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uniq_device_token (token),
      KEY idx_device_user (user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await connection.end();
  console.log('Push device_tokens migration complete');
}

migrate().catch((error) => {
  console.error('migratePush failed:', error.message);
  process.exit(1);
});

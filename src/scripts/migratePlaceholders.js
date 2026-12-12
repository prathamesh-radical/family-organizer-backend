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

async function migrate() {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'famly_db',
  });

  if (!(await columnExists(connection, 'users', 'is_placeholder'))) {
    await connection.query(
      'ALTER TABLE users ADD COLUMN is_placeholder TINYINT(1) NOT NULL DEFAULT 0 AFTER timezone'
    );
    console.log('added users.is_placeholder');
  } else {
    console.log('skip users.is_placeholder');
  }

  await connection.end();
}

migrate().catch((error) => {
  console.error(error);
  process.exit(1);
});

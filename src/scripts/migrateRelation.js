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

  if (!(await columnExists(connection, 'family_members', 'relation'))) {
    await connection.query(
      "ALTER TABLE family_members ADD COLUMN relation VARCHAR(80) NULL AFTER role"
    );
    console.log('added family_members.relation');
  } else {
    console.log('skip family_members.relation');
  }

  await connection.end();
}

migrate().catch((error) => {
  console.error(error);
  process.exit(1);
});

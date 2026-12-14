const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const env = require('../config/env');

async function initDb() {
  const schemaPath = path.join(__dirname, '..', '..', 'sql', '001_schema.sql');
  const seedPath = path.join(__dirname, '..', '..', 'sql', '002_seed_violations.sql');
  const hotspotPath = path.join(__dirname, '..', '..', 'sql', '003_hotspot_indexes.sql');

  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  const seedSql = fs.readFileSync(seedPath, 'utf8');
  const hotspotSql = fs.readFileSync(hotspotPath, 'utf8');

  const conn = await mysql.createConnection({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    multipleStatements: true,
  });

  try {
    console.log('Applying MySQL schema...');
    await conn.query(schemaSql);

    console.log('Seeding Appendix C violations...');
    await conn.query(seedSql);

    console.log('Applying Space-Time Hotspot indexes and views...');
    await conn.query(hotspotSql);

    console.log('Seeding default development users...');
    const defaultPasswordHash = await bcrypt.hash('Tsekpoint@2026', 10);
    const defaultUsers = [
      ['enforcer1', defaultPasswordHash, 'Traffic Enforcer One', 'enforcer', 'ENF-001'],
      ['admin1', defaultPasswordHash, 'Police Station Admin', 'police_admin', 'PNP-001'],
      ['treasurer1', defaultPasswordHash, 'Municipal Treasurer Staff', 'treasurer', 'MTO-001'],
    ];

    for (const u of defaultUsers) {
      await conn.execute(
        `INSERT INTO tsekpoint_db.users (username, password_hash, full_name, role, badge_or_employee_no)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE full_name = VALUES(full_name)`,
        u
      );
    }

    console.log('Database initialized successfully!');
    console.log('Default dev accounts (password: Tsekpoint@2026): enforcer1, admin1, treasurer1');
  } finally {
    await conn.end();
  }
}

initDb().catch((err) => {
  console.error('Failed to initialize database:', err.message);
  process.exit(1);
});

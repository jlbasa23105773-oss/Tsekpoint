const crypto = require('crypto');
const mysql = require('mysql2/promise');
const env = require('../config/env');
const { formatPstIso, toMysqlUtcDatetime } = require('../utils/pstTime');

/**
 * Optional synthetic seed script for testing Space-Time Hotspot Analysis
 * across San Fabian barangays, dates, and PST hours.
 * Usage: npm --prefix backend run db:seed-demo
 */
const CLUSTERS = [
  { barangay: 'Poblacion', place: 'Public Market & National Highway', lat: 16.1210, lng: 120.4030, weight: 6 },
  { barangay: 'Nibaliw Central', place: 'Nibaliw Crossing', lat: 16.1292, lng: 120.3988, weight: 4 },
  { barangay: 'Tempra-Guilig', place: 'Manila North Road Junction', lat: 16.1162, lng: 120.4058, weight: 3 },
  { barangay: 'Alacan', place: 'Alacan Highway Checkpoint', lat: 16.1538, lng: 120.4152, weight: 2 },
  { barangay: 'Cayanga', place: 'Cayanga Bridge Approach', lat: 16.1018, lng: 120.3912, weight: 2 },
  { barangay: 'Binday', place: 'Binday Barangay Road', lat: 16.1165, lng: 120.4495, weight: 1 },
  { barangay: 'Rabon', place: 'Rabon Boundary Checkpoint', lat: 16.1642, lng: 120.4265, weight: 1 },
  { barangay: 'Bolasi', place: 'Bolasi Coastal Road', lat: 16.1356, lng: 120.4085, weight: 1 },
];

async function seedDemo() {
  const conn = await mysql.createConnection({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    database: env.db.database,
  });

  try {
    const [[enforcer]] = await conn.execute(
      "SELECT id FROM users WHERE role = 'enforcer' ORDER BY id ASC LIMIT 1"
    );
    if (!enforcer) {
      throw new Error('No enforcer user found. Run `npm run db:init` first.');
    }

    const [violations] = await conn.execute(
      'SELECT id, violation_name, fine_amount FROM violations_ref WHERE is_active = 1'
    );
    if (violations.length === 0) {
      throw new Error('No violations found. Run `npm run db:init` first.');
    }

    const now = Date.now();
    let inserted = 0;

    // Generate 10 days of synthetic apprehensions with intensifying activity in Poblacion/Nibaliw
    for (let dayOffset = 9; dayOffset >= 0; dayOffset--) {
      for (const c of CLUSTERS) {
        const multiplier = c.barangay === 'Poblacion' && dayOffset < 4 ? 2 : 1;
        const countToday = c.weight * multiplier;

        for (let k = 0; k < countToday; k++) {
          const idx = inserted + 1;
          const ticketNumber = `DEMO-SF-${String(idx).padStart(4, '0')}`;
          const uuid = crypto.randomUUID();
          // Peak hours: 08:00-11:00 and 15:00-18:00 PST
          const hourPst = k % 2 === 0 ? 8 + (k % 4) : 15 + (k % 4);
          const dayMs = now - dayOffset * 24 * 60 * 60 * 1000;
          const d = new Date(dayMs);
          // Construct UTC corresponding to hourPst (+08:00)
          const utcDate = new Date(
            Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hourPst - 8, (idx * 7) % 60, 0)
          );
          const pstStr = formatPstIso(utcDate);
          const dueUtc = new Date(utcDate.getTime() + 3 * 24 * 60 * 60 * 1000);

          const viol = violations[idx % violations.length];
          const fine = Number(viol.fine_amount);
          // Leave ~10% without GPS to verify barangay centroid fallback
          const omitGps = idx % 10 === 0;
          const lat = omitGps ? null : Number((c.lat + ((idx % 5) - 2) * 0.0004).toFixed(7));
          const lng = omitGps ? null : Number((c.lng + ((idx % 7) - 3) * 0.0004).toFixed(7));

          const [res] = await conn.execute(
            `INSERT IGNORE INTO citations (
              citation_uuid, ticket_number, device_id, enforcer_id,
              violator_name, address, license_number, plate_number, vehicle_type, ocr_used,
              barangay, place_details, latitude, longitude,
              apprehended_at_pst, apprehended_at_utc,
              clock_drift_seconds, clock_drift_flagged, signature_valid, review_status,
              total_fine, payment_status, due_at
            ) VALUES (?, ?, 'demo-device', ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 0, 0, 1, 'clean', ?, 'unpaid', ?)`,
            [
              uuid,
              ticketNumber,
              enforcer.id,
              `Demo Driver ${idx}`,
              `${c.barangay}, San Fabian, Pangasinan`,
              `A01-24-${String(100000 + idx)}`,
              `SF ${1000 + idx}`,
              idx % 3 === 0 ? 'Tricycle' : 'Motorcycle',
              c.barangay,
              c.place,
              lat,
              lng,
              pstStr,
              toMysqlUtcDatetime(utcDate),
              fine,
              toMysqlUtcDatetime(dueUtc),
            ]
          );

          if (res.affectedRows > 0) {
            await conn.execute(
              `INSERT INTO citation_items (citation_id, violation_id, violation_name_snapshot, fine_at_issuance)
               VALUES (?, ?, ?, ?)`,
              [res.insertId, viol.id, viol.violation_name, fine]
            );
            inserted += 1;
          }
        }
      }
    }

    console.log(`Seeded ${inserted} demo citations across San Fabian barangays.`);
  } finally {
    await conn.end();
  }
}

seedDemo().catch((err) => {
  console.error('Demo seed failed:', err.message);
  process.exit(1);
});

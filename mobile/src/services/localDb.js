const SQLite = require('react-native-sqlite-storage');
const { APPENDIX_C_VIOLATIONS } = require('../constants/violationsSeed');

SQLite.enablePromise(true);

let dbInstance = null;

async function getDb() {
  if (dbInstance) return dbInstance;
  dbInstance = await SQLite.openDatabase({ name: 'tsekpoint_offline.db', location: 'default' });
  await initTables(dbInstance);
  return dbInstance;
}

async function initTables(db) {
  await db.executeSql(`
    CREATE TABLE IF NOT EXISTS local_violations_ref (
      id INTEGER PRIMARY KEY,
      code TEXT NOT NULL,
      violation_name TEXT NOT NULL,
      fine_amount REAL NOT NULL
    );
  `);

  await db.executeSql(`
    CREATE TABLE IF NOT EXISTS local_citations (
      citation_uuid TEXT PRIMARY KEY,
      device_id TEXT NOT NULL,
      enforcer_id INTEGER NOT NULL,
      violator_name TEXT NOT NULL,
      address TEXT NOT NULL,
      license_number TEXT NOT NULL,
      plate_number TEXT NOT NULL,
      date_of_birth TEXT,
      vehicle_type TEXT NOT NULL,
      ocr_used INTEGER NOT NULL DEFAULT 0,
      barangay TEXT NOT NULL,
      place_details TEXT,
      latitude REAL,
      longitude REAL,
      apprehended_at_pst TEXT NOT NULL,
      violation_ids_json TEXT NOT NULL,
      violator_signature_base64 TEXT,
      payload_signature TEXT,
      total_fine REAL NOT NULL,
      sync_status TEXT NOT NULL DEFAULT 'pending',
      upload_attempts INTEGER NOT NULL DEFAULT 0,
      last_attempt_at TEXT,
      last_error TEXT,
      server_ticket_number TEXT,
      created_at_ms INTEGER NOT NULL
    );
  `);

  const [countRes] = await db.executeSql('SELECT COUNT(*) AS cnt FROM local_violations_ref');
  if (countRes.rows.item(0).cnt === 0) {
    for (const v of APPENDIX_C_VIOLATIONS) {
      await db.executeSql(
        'INSERT INTO local_violations_ref (id, code, violation_name, fine_amount) VALUES (?, ?, ?, ?)',
        [v.id, v.code, v.violation_name, v.fine_amount]
      );
    }
  }
}

async function getCachedViolations() {
  const db = await getDb();
  const [res] = await db.executeSql('SELECT * FROM local_violations_ref ORDER BY id ASC');
  const items = [];
  for (let i = 0; i < res.rows.length; i += 1) {
    items.push(res.rows.item(i));
  }
  return items;
}

async function replaceCachedViolations(violations) {
  const db = await getDb();
  await db.executeSql('DELETE FROM local_violations_ref');
  for (const v of violations) {
    await db.executeSql(
      'INSERT INTO local_violations_ref (id, code, violation_name, fine_amount) VALUES (?, ?, ?, ?)',
      [v.id, v.code, v.violation_name, Number(v.fine_amount)]
    );
  }
}

async function saveCitationOffline(citation) {
  const db = await getDb();
  await db.executeSql(
    `INSERT INTO local_citations (
      citation_uuid, device_id, enforcer_id,
      violator_name, address, license_number, plate_number, date_of_birth, vehicle_type, ocr_used,
      barangay, place_details, latitude, longitude, apprehended_at_pst,
      violation_ids_json, violator_signature_base64, payload_signature, total_fine,
      sync_status, upload_attempts, created_at_ms
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?)`,
    [
      citation.citationUuid,
      citation.deviceId,
      citation.enforcerId,
      citation.violatorName,
      citation.address,
      citation.licenseNumber,
      citation.plateNumber,
      citation.dateOfBirth || null,
      citation.vehicleType,
      citation.ocrUsed ? 1 : 0,
      citation.barangay,
      citation.placeDetails || null,
      citation.latitude ?? null,
      citation.longitude ?? null,
      citation.apprehendedAtPst,
      JSON.stringify(citation.violationIds),
      citation.violatorSignatureBase64 || null,
      citation.payloadSignature || null,
      Number(citation.totalFine),
      Date.now(),
    ]
  );
}

async function getPendingOrFailedCitations() {
  const db = await getDb();
  const [res] = await db.executeSql(
    "SELECT * FROM local_citations WHERE sync_status IN ('pending', 'failed') ORDER BY created_at_ms ASC"
  );
  const items = [];
  for (let i = 0; i < res.rows.length; i += 1) {
    items.push(res.rows.item(i));
  }
  return items;
}

async function getAllLocalCitations() {
  const db = await getDb();
  const [res] = await db.executeSql('SELECT * FROM local_citations ORDER BY created_at_ms DESC');
  const items = [];
  for (let i = 0; i < res.rows.length; i += 1) {
    items.push(res.rows.item(i));
  }
  return items;
}

async function markSynced(citationUuid, serverTicketNumber) {
  const db = await getDb();
  await db.executeSql(
    `UPDATE local_citations
     SET sync_status = 'synced',
         upload_attempts = upload_attempts + 1,
         last_attempt_at = ?,
         last_error = NULL,
         server_ticket_number = ?
     WHERE citation_uuid = ?`,
    [new Date().toISOString(), serverTicketNumber || null, citationUuid]
  );
}

async function markFailed(citationUuid, errorMessage) {
  const db = await getDb();
  await db.executeSql(
    `UPDATE local_citations
     SET sync_status = 'failed',
         upload_attempts = upload_attempts + 1,
         last_attempt_at = ?,
         last_error = ?
     WHERE citation_uuid = ?`,
    [new Date().toISOString(), String(errorMessage || 'Upload failed'), citationUuid]
  );
}

module.exports = {
  getCachedViolations,
  replaceCachedViolations,
  saveCitationOffline,
  getPendingOrFailedCitations,
  getAllLocalCitations,
  markSynced,
  markFailed,
};

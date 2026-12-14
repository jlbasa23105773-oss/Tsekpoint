const env = require('../config/env');
const { computeClockDriftSeconds, toMysqlUtcDatetime } = require('../utils/pstTime');
const { verifyCitationSignature } = require('../utils/cryptoVerify');
const { createHttpError } = require('../middleware/errorHandler');

/**
 * Evaluates timestamp drift and cryptographic signature integrity for a synced citation.
 */
function evaluateCitationIntegrity({
  citation,
  payloadSignature,
  publicKeyPem,
  serverNow = new Date(),
  toleranceSeconds = env.clockDriftToleranceSeconds,
}) {
  const driftSeconds = computeClockDriftSeconds(citation.apprehendedAtPst, serverNow);
  if (driftSeconds === null) {
    throw createHttpError(400, 'Invalid apprehendedAtPst timestamp format');
  }

  const clockDriftFlagged = Math.abs(driftSeconds) > toleranceSeconds;
  const sigResult = verifyCitationSignature(citation, payloadSignature, publicKeyPem);

  const reasons = [];
  if (clockDriftFlagged) {
    reasons.push(`CLOCK_DRIFT_EXCEEDED(${driftSeconds}s)`);
  }
  if (!sigResult.valid) {
    reasons.push(sigResult.reason);
  }

  return {
    driftSeconds,
    clockDriftFlagged,
    signatureValid: sigResult.valid,
    reviewStatus: reasons.length > 0 ? 'flagged' : 'clean',
    flagReason: reasons.length > 0 ? reasons.join('; ') : null,
  };
}

/**
 * Generates a deterministic human-readable ticket number from the citation UUID and PST timestamp.
 */
function buildTicketNumber(citationUuid, apprehendedAtUtc) {
  const y = apprehendedAtUtc.getUTCFullYear();
  const m = String(apprehendedAtUtc.getUTCMonth() + 1).padStart(2, '0');
  const d = String(apprehendedAtUtc.getUTCDate()).padStart(2, '0');
  const suffix = citationUuid.replace(/-/g, '').slice(0, 8).toUpperCase();
  return `SF-${y}${m}${d}-${suffix}`;
}

/**
 * Idempotently stores a single citation inside an active DB transaction.
 * If citation_uuid already exists, returns duplicate=true without creating a second record.
 */
async function syncSingleCitationTx(conn, { payload, enforcerUser, serverNow = new Date() }) {
  const {
    citationUuid,
    deviceId,
    violatorName,
    address,
    licenseNumber,
    plateNumber,
    dateOfBirth = null,
    vehicleType,
    ocrUsed = false,
    barangay,
    placeDetails = null,
    latitude = null,
    longitude = null,
    apprehendedAtPst,
    violationIds,
    violatorSignatureBase64 = null,
    payloadSignature = null,
  } = payload;

  if (!citationUuid || !deviceId || !violatorName || !address || !licenseNumber || !plateNumber || !vehicleType || !barangay || !apprehendedAtPst) {
    throw createHttpError(400, 'Missing required citation fields');
  }
  if (!Array.isArray(violationIds) || violationIds.length === 0) {
    throw createHttpError(400, 'At least one violationId is required');
  }

  // 1. Idempotency check by unique citation_uuid
  const [existingRows] = await conn.execute(
    'SELECT id, ticket_number, server_received_at, review_status, flag_reason FROM citations WHERE citation_uuid = ? LIMIT 1',
    [citationUuid]
  );

  if (existingRows.length > 0) {
    const existing = existingRows[0];
    return {
      duplicate: true,
      citationId: existing.id,
      ticketNumber: existing.ticket_number,
      serverReceivedAt: existing.server_received_at,
      reviewStatus: existing.review_status,
      flagReason: existing.flag_reason,
    };
  }

  // 2. Fetch authoritative violation prices from central violations_ref table
  const uniqueIds = [...new Set(violationIds.map(Number))];
  const placeholders = uniqueIds.map(() => '?').join(',');
  const [violationRows] = await conn.execute(
    `SELECT id, violation_name, fine_amount FROM violations_ref WHERE id IN (${placeholders}) AND is_active = 1`,
    uniqueIds
  );

  if (violationRows.length !== uniqueIds.length) {
    throw createHttpError(400, 'One or more violationIds are invalid or inactive');
  }

  const totalFine = violationRows.reduce((sum, row) => sum + Number(row.fine_amount), 0);

  // 3. Evaluate timestamp drift and cryptographic signature
  const integrity = evaluateCitationIntegrity({
    citation: {
      citationUuid,
      deviceId,
      enforcerId: enforcerUser.id,
      violatorName,
      licenseNumber,
      plateNumber,
      barangay,
      apprehendedAtPst,
      violationIds: uniqueIds,
    },
    payloadSignature,
    publicKeyPem: enforcerUser.device_public_key,
    serverNow,
  });

  const apprehendedDate = new Date(apprehendedAtPst);
  const dueDate = new Date(apprehendedDate.getTime() + env.paymentDeadlineDays * 24 * 60 * 60 * 1000);
  const ticketNumber = buildTicketNumber(citationUuid, apprehendedDate);

  // 4. Insert citation record
  const [insertResult] = await conn.execute(
    `INSERT INTO citations (
      citation_uuid, ticket_number, device_id, enforcer_id,
      violator_name, address, license_number, plate_number, date_of_birth, vehicle_type, ocr_used,
      barangay, place_details, latitude, longitude,
      apprehended_at_pst, apprehended_at_utc, server_received_at,
      clock_drift_seconds, clock_drift_flagged, payload_signature, signature_valid,
      review_status, flag_reason, violator_signature_base64, total_fine,
      payment_status, due_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unpaid', ?)`,
    [
      citationUuid,
      ticketNumber,
      deviceId,
      enforcerUser.id,
      violatorName.trim(),
      address.trim(),
      licenseNumber.trim().toUpperCase(),
      plateNumber.trim().toUpperCase(),
      dateOfBirth || null,
      vehicleType.trim(),
      ocrUsed ? 1 : 0,
      barangay.trim(),
      placeDetails,
      latitude,
      longitude,
      apprehendedAtPst,
      toMysqlUtcDatetime(apprehendedDate),
      toMysqlUtcDatetime(serverNow),
      integrity.driftSeconds,
      integrity.clockDriftFlagged ? 1 : 0,
      payloadSignature,
      integrity.signatureValid ? 1 : 0,
      integrity.reviewStatus,
      integrity.flagReason,
      violatorSignatureBase64,
      totalFine.toFixed(2),
      toMysqlUtcDatetime(dueDate).slice(0, 19),
    ]
  );

  const citationId = insertResult.insertId;

  // 5. Insert citation line items
  for (const v of violationRows) {
    await conn.execute(
      `INSERT INTO citation_items (citation_id, violation_id, violation_name_snapshot, fine_at_issuance)
       VALUES (?, ?, ?, ?)`,
      [citationId, v.id, v.violation_name, v.fine_amount]
    );
  }

  return {
    duplicate: false,
    citationId,
    ticketNumber,
    serverReceivedAt: serverNow.toISOString(),
    reviewStatus: integrity.reviewStatus,
    flagReason: integrity.flagReason,
    signatureValid: integrity.signatureValid,
    clockDriftSeconds: integrity.driftSeconds,
    totalFine,
  };
}

module.exports = {
  evaluateCitationIntegrity,
  buildTicketNumber,
  syncSingleCitationTx,
};

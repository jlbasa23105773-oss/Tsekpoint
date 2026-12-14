/**
 * Offline-First FIFO Synchronization Engine.
 * - Uploads only pending/failed records, one record at a time.
 * - Prevents duplicate concurrent uploads using inFlightUuids.
 * - Compares device clock against server clock and stores drift metadata.
 */
function createSyncEngine({ store, fetchFn = fetch, apiBaseUrl, getToken }) {
  const inFlightUuids = new Set();
  let lastClockDiffMs = 0;

  async function checkClockOffset() {
    try {
      const t0 = Date.now();
      const res = await fetchFn(`${apiBaseUrl}/api/sync/server-time`);
      if (!res.ok) return null;
      const data = await res.json();
      const t1 = Date.now();
      const midpoint = Math.round((t0 + t1) / 2);
      lastClockDiffMs = midpoint - Number(data.epochMs);
      return lastClockDiffMs;
    } catch {
      return null;
    }
  }

  async function syncPending() {
    const token = await getToken();
    if (!token) {
      return { synced: 0, failed: 0, skipped: 0, clockDiffMs: lastClockDiffMs };
    }

    await checkClockOffset();
    const queue = await store.getPendingOrFailedCitations();

    let synced = 0;
    let failed = 0;
    let skipped = 0;

    for (const row of queue) {
      if (inFlightUuids.has(row.citation_uuid)) {
        skipped += 1;
        continue;
      }

      inFlightUuids.add(row.citation_uuid);
      try {
        const body = {
          citationUuid: row.citation_uuid,
          deviceId: row.device_id,
          violatorName: row.violator_name,
          address: row.address,
          licenseNumber: row.license_number,
          plateNumber: row.plate_number,
          dateOfBirth: row.date_of_birth,
          vehicleType: row.vehicle_type,
          ocrUsed: Boolean(row.ocr_used),
          barangay: row.barangay,
          placeDetails: row.place_details,
          latitude: row.latitude,
          longitude: row.longitude,
          apprehendedAtPst: row.apprehended_at_pst,
          violationIds: JSON.parse(row.violation_ids_json),
          violatorSignatureBase64: row.violator_signature_base64,
          payloadSignature: row.payload_signature,
        };

        const res = await fetchFn(`${apiBaseUrl}/api/sync/citations`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(body),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }

        await store.markSynced(row.citation_uuid, data.ticketNumber);
        synced += 1;
      } catch (err) {
        await store.markFailed(row.citation_uuid, err.message);
        failed += 1;
      } finally {
        inFlightUuids.delete(row.citation_uuid);
      }
    }

    return { synced, failed, skipped, clockDiffMs: lastClockDiffMs };
  }

  return {
    syncPending,
    checkClockOffset,
    getLastClockDiffMs: () => lastClockDiffMs,
    getInFlightCount: () => inFlightUuids.size,
  };
}

module.exports = { createSyncEngine };

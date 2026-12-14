const test = require('node:test');
const assert = require('node:assert/strict');

const { APPENDIX_C_VIOLATIONS } = require('../src/constants/violationsSeed');
const { parseIdOcrText } = require('../src/utils/ocrParser');
const { formatThermalTicket } = require('../src/utils/escPosTicket');
const { createSyncEngine } = require('../src/services/syncEngine');

test('Appendix C violations seed contains all 20 violations with exact fines', () => {
  assert.equal(APPENDIX_C_VIOLATIONS.length, 20);
  const muffler = APPENDIX_C_VIOLATIONS.find((v) => v.violation_name === 'Muffler');
  assert.equal(muffler.fine_amount, 1000.0);
  const others = APPENDIX_C_VIOLATIONS.filter((v) => v.violation_name !== 'Muffler');
  assert.equal(others.length, 19);
  for (const v of others) {
    assert.equal(v.fine_amount, 300.0);
  }
});

test('parseIdOcrText extracts Philippine driver license and vehicle registration fields', () => {
  const sampleOcr = `
    REPUBLIC OF THE PHILIPPINES
    LAND TRANSPORTATION OFFICE
    DRIVER'S LICENSE
    Last Name, First Name, Middle Name
    DELA CRUZ, JUAN SANTOS
    Address: BRGY. POBLACION, SAN FABIAN, PANGASINAN
    License No: A01-23-456789
    Date of Birth: 1994/08/15
    Plate No: ABC 1234
  `;

  const parsed = parseIdOcrText(sampleOcr);
  assert.equal(parsed.name, 'DELA CRUZ, JUAN SANTOS');
  assert.equal(parsed.licenseNumber, 'A01-23-456789');
  assert.equal(parsed.address, 'BRGY. POBLACION, SAN FABIAN, PANGASINAN');
  assert.equal(parsed.plateNumber, 'ABC 1234');
  assert.equal(parsed.dateOfBirth, '1994-08-15');
});

test('formatThermalTicket formats violations, total fine, and San Fabian 3-day notice', () => {
  const ticket = formatThermalTicket({
    citationUuid: '11111111-2222-4333-8444-555555555555',
    apprehendedAtPst: '2026-10-15T10:00:00.000+08:00',
    barangay: 'Poblacion',
    violatorName: 'Juan Dela Cruz',
    licenseNumber: 'A01-23-456789',
    plateNumber: 'ABC 1234',
    vehicleType: 'Motorcycle',
    enforcerId: 1,
    violations: [
      { violation_name: 'Riding a Motorcycle w/o Protective Helmet', fine_amount: 300 },
      { violation_name: 'Muffler', fine_amount: 1000 },
    ],
  });

  assert.match(ticket, /MUNICIPALITY OF SAN FABIAN/);
  assert.match(ticket, /TOTAL FINE: PHP 1300\.00/);
  assert.match(ticket, /three \(3\) days/);
});

test('createSyncEngine uploads FIFO individually and isolates partial failures', async () => {
  const records = [
    {
      citation_uuid: 'uuid-1',
      device_id: 'dev-1',
      violator_name: 'Driver One',
      address: 'San Fabian',
      license_number: 'A01-11-111111',
      plate_number: 'AAA 111',
      date_of_birth: null,
      vehicle_type: 'Motorcycle',
      ocr_used: 1,
      barangay: 'Poblacion',
      place_details: null,
      latitude: null,
      longitude: null,
      apprehended_at_pst: '2026-10-15T09:00:00.000+08:00',
      violation_ids_json: '[1]',
      violator_signature_base64: 'data:image/png;base64,AAA',
      payload_signature: 'sig1',
      sync_status: 'pending',
    },
    {
      citation_uuid: 'uuid-2',
      device_id: 'dev-1',
      violator_name: 'Driver Two',
      address: 'San Fabian',
      license_number: 'A02-22-222222',
      plate_number: 'BBB 222',
      date_of_birth: null,
      vehicle_type: 'Tricycle',
      ocr_used: 0,
      barangay: 'Nibaliw',
      place_details: null,
      latitude: null,
      longitude: null,
      apprehended_at_pst: '2026-10-15T09:05:00.000+08:00',
      violation_ids_json: '[20]',
      violator_signature_base64: 'data:image/png;base64,BBB',
      payload_signature: 'sig2',
      sync_status: 'pending',
    },
  ];

  const syncedUuids = [];
  const failedUuids = [];

  const mockStore = {
    async getPendingOrFailedCitations() {
      return records;
    },
    async markSynced(uuid) {
      syncedUuids.push(uuid);
    },
    async markFailed(uuid) {
      failedUuids.push(uuid);
    },
  };

  const mockFetch = async (url, opts) => {
    if (url.endsWith('/api/sync/server-time')) {
      return { ok: true, async json() { return { epochMs: Date.now() }; } };
    }
    const body = JSON.parse(opts.body);
    if (body.citationUuid === 'uuid-1') {
      return { ok: false, status: 500, async json() { return { error: 'Temporary failure' }; } };
    }
    return { ok: true, status: 201, async json() { return { ticketNumber: 'SF-20261015-UUID2' }; } };
  };

  const engine = createSyncEngine({
    store: mockStore,
    fetchFn: mockFetch,
    apiBaseUrl: 'http://localhost:4000',
    getToken: async () => 'jwt-token',
  });

  const summary = await engine.syncPending();
  assert.equal(summary.synced, 1);
  assert.equal(summary.failed, 1);
  assert.deepEqual(failedUuids, ['uuid-1']);
  assert.deepEqual(syncedUuids, ['uuid-2']);
});

test('mobile canonical payload matches backend cryptoVerify byte-for-byte', () => {
  const { buildCanonicalCitationPayload: mobileCanonical } = require('../src/services/keystoreSigner');
  const { buildCanonicalCitationPayload: backendCanonical } = require('../../backend/src/utils/cryptoVerify');

  const sample = {
    citationUuid: '99999999-8888-4777-8666-555555555555',
    deviceId: 'android-dev-01',
    enforcerId: 3,
    violatorName: 'Maria Clara',
    licenseNumber: 'n02-22-111111',
    plateNumber: 'xyz 9876',
    barangay: 'Poblacion',
    apprehendedAtPst: '2026-10-15T10:00:00.000+08:00',
    violationIds: [20, 4, 1],
  };

  assert.equal(mobileCanonical(sample), backendCanonical(sample));
});

test('San Fabian barangay list includes all 34 official barangays', () => {
  const { SAN_FABIAN_BARANGAYS } = require('../src/constants/sanFabianBarangays');
  assert.equal(SAN_FABIAN_BARANGAYS.length, 34);
  assert.ok(SAN_FABIAN_BARANGAYS.includes('Poblacion'));
  assert.ok(SAN_FABIAN_BARANGAYS.includes('Lipit-Tomeeng'));
  assert.ok(SAN_FABIAN_BARANGAYS.includes('Tempra-Guilig'));
});

test('locationService returns null gracefully when native geolocation module is unavailable', async () => {
  const { captureCurrentCoordinates } = require('../src/services/locationService');
  const coords = await captureCurrentCoordinates(100);
  assert.equal(coords, null);
});

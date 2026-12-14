const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { formatPstIso, computeClockDriftSeconds } = require('../src/utils/pstTime');
const { buildCanonicalCitationPayload, verifyCitationSignature } = require('../src/utils/cryptoVerify');
const { evaluateCitationIntegrity, syncSingleCitationTx } = require('../src/services/citationService');
const { requireRole } = require('../src/middleware/auth');

test('formatPstIso formats UTC date into +08:00 ISO string', () => {
  const utcDate = new Date('2026-10-15T01:30:00.000Z');
  assert.equal(formatPstIso(utcDate), '2026-10-15T09:30:00.000+08:00');
});

test('computeClockDriftSeconds calculates signed difference accurately', () => {
  const serverDate = new Date('2026-10-15T02:00:00.000Z'); // 10:00:00 PST
  const deviceAhead = '2026-10-15T10:07:00.000+08:00'; // +420s ahead
  assert.equal(computeClockDriftSeconds(deviceAhead, serverDate), 420);
});

test('verifyCitationSignature validates ECDSA signature and rejects tampered payload', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });

  const citation = {
    citationUuid: '11111111-2222-4333-8444-555555555555',
    deviceId: 'android-dev-01',
    enforcerId: 1,
    violatorName: 'Juan Dela Cruz',
    licenseNumber: 'A01-23-456789',
    plateNumber: 'ABC 1234',
    barangay: 'Poblacion',
    apprehendedAtPst: '2026-10-15T10:00:00.000+08:00',
    violationIds: [20, 4],
  };

  const canonical = buildCanonicalCitationPayload(citation);
  const signer = crypto.createSign('SHA256');
  signer.update(canonical, 'utf8');
  const signatureBase64 = signer.sign(privateKey, 'base64');

  assert.deepEqual(verifyCitationSignature(citation, signatureBase64, publicKeyPem), {
    valid: true,
    reason: null,
  });

  const tampered = { ...citation, apprehendedAtPst: '2026-10-15T10:05:00.000+08:00' };
  const tamperedRes = verifyCitationSignature(tampered, signatureBase64, publicKeyPem);
  assert.equal(tamperedRes.valid, false);
  assert.equal(tamperedRes.reason, 'INVALID_SIGNATURE');
});

test('evaluateCitationIntegrity flags excessive clock drift and keeps clean records clean', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });

  const citation = {
    citationUuid: '11111111-2222-4333-8444-666666666666',
    deviceId: 'android-dev-02',
    enforcerId: 1,
    violatorName: 'Maria Clara',
    licenseNumber: 'N02-22-111111',
    plateNumber: 'XYZ 9876',
    barangay: 'Nibaliw',
    apprehendedAtPst: '2026-10-15T10:00:00.000+08:00',
    violationIds: [1],
  };

  const signer = crypto.createSign('SHA256');
  signer.update(buildCanonicalCitationPayload(citation), 'utf8');
  const signatureBase64 = signer.sign(privateKey, 'base64');

  const cleanResult = evaluateCitationIntegrity({
    citation,
    payloadSignature: signatureBase64,
    publicKeyPem,
    serverNow: new Date('2026-10-15T02:01:00.000Z'), // 60s diff
    toleranceSeconds: 300,
  });
  assert.equal(cleanResult.reviewStatus, 'clean');
  assert.equal(cleanResult.signatureValid, true);
  assert.equal(cleanResult.clockDriftFlagged, false);

  const driftedResult = evaluateCitationIntegrity({
    citation,
    payloadSignature: signatureBase64,
    publicKeyPem,
    serverNow: new Date('2026-10-15T02:20:00.000Z'), // 1200s diff
    toleranceSeconds: 300,
  });
  assert.equal(driftedResult.reviewStatus, 'flagged');
  assert.equal(driftedResult.clockDriftFlagged, true);
  assert.match(driftedResult.flagReason, /CLOCK_DRIFT_EXCEEDED/);
});

test('syncSingleCitationTx handles idempotent duplicate UUID uploads without inserting twice', async () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });

  const stored = [];
  const mockConn = {
    async execute(sql, params) {
      if (sql.includes('FROM citations WHERE citation_uuid')) {
        const found = stored.find((r) => r.citation_uuid === params[0]);
        return [found ? [found] : []];
      }
      if (sql.includes('FROM violations_ref WHERE id IN')) {
        return [[
          { id: 1, violation_name: 'Dazzling Light', fine_amount: '300.00' },
          { id: 20, violation_name: 'Muffler', fine_amount: '1000.00' },
        ]];
      }
      if (sql.startsWith('INSERT INTO citations')) {
        const row = {
          id: 42,
          citation_uuid: params[0],
          ticket_number: params[1],
          server_received_at: new Date(),
          review_status: params[22],
          flag_reason: params[23],
        };
        stored.push(row);
        return [{ insertId: 42 }];
      }
      if (sql.startsWith('INSERT INTO citation_items')) {
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };

  const payloadBase = {
    citationUuid: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    deviceId: 'dev-1',
    violatorName: 'Pedro Penduko',
    address: 'San Fabian, Pangasinan',
    licenseNumber: 'D01-20-999999',
    plateNumber: 'DEF 456',
    vehicleType: 'Motorcycle',
    barangay: 'Tempra-Guilig',
    apprehendedAtPst: '2026-10-15T10:00:00.000+08:00',
    violationIds: [1, 20],
  };

  const signer = crypto.createSign('SHA256');
  signer.update(
    buildCanonicalCitationPayload({ ...payloadBase, enforcerId: 7 }),
    'utf8'
  );
  const payloadSignature = signer.sign(privateKey, 'base64');

  const enforcerUser = { id: 7, device_public_key: publicKeyPem };
  const serverNow = new Date('2026-10-15T02:00:30.000Z');

  const first = await syncSingleCitationTx(mockConn, {
    payload: { ...payloadBase, payloadSignature },
    enforcerUser,
    serverNow,
  });
  assert.equal(first.duplicate, false);
  assert.equal(first.citationId, 42);
  assert.equal(first.totalFine, 1300);
  assert.equal(first.reviewStatus, 'clean');

  const second = await syncSingleCitationTx(mockConn, {
    payload: { ...payloadBase, payloadSignature },
    enforcerUser,
    serverNow,
  });
  assert.equal(second.duplicate, true);
  assert.equal(second.citationId, 42);
  assert.equal(stored.length, 1);
});

test('requireRole middleware blocks unauthorized roles with 403', () => {
  const guard = requireRole('treasurer');
  let statusCode = null;
  let body = null;
  let nextCalled = false;

  guard(
    { user: { id: 1, role: 'enforcer' } },
    {
      status(code) {
        statusCode = code;
        return this;
      },
      json(payload) {
        body = payload;
      },
    },
    () => {
      nextCalled = true;
    }
  );

  assert.equal(nextCalled, false);
  assert.equal(statusCode, 403);
  assert.deepEqual(body.requiredRoles, ['treasurer']);
});

test('createApp serves Bootstrap web portal, vendor assets, and /api/sync/server-time', async () => {
  const { createApp } = require('../src/app');
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    const [indexRes, cssRes, timeRes] = await Promise.all([
      fetch(`${base}/`),
      fetch(`${base}/vendor/bootstrap/css/bootstrap.min.css`),
      fetch(`${base}/api/sync/server-time`),
    ]);

    assert.equal(indexRes.status, 200);
    const html = await indexRes.text();
    assert.match(html, /TSEKPOINT/i);

    assert.equal(cssRes.status, 200);
    assert.equal(timeRes.status, 200);
    const timeJson = await timeRes.json();
    assert.match(timeJson.serverTimePst, /\+08:00$/);
    assert.equal(typeof timeJson.epochMs, 'number');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('POST /api/hotspots/space-time enforces auth and handles unreachable python service cleanly', async () => {
  const jwt = require('jsonwebtoken');
  const env = require('../src/config/env');
  const { createApp } = require('../src/app');

  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const originalFetch = global.fetch;
  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    // Unauthenticated request should fail with 401
    const unauthRes = await originalFetch(`${base}/api/hotspots/space-time`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeStep: '1D' }),
    });
    assert.equal(unauthRes.status, 401);

    // Enforcer role should be blocked with 403
    const enforcerToken = jwt.sign({ id: 1, username: 'enf', role: 'enforcer', fullName: 'Enf' }, env.jwt.secret);
    const enfRes = await originalFetch(`${base}/api/hotspots/space-time`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${enforcerToken}`,
      },
      body: JSON.stringify({ timeStep: '1D' }),
    });
    assert.equal(enfRes.status, 403);

    // Police admin with mocked unreachable python service returns clean 503
    const adminToken = jwt.sign({ id: 2, username: 'adm', role: 'police_admin', fullName: 'Adm' }, env.jwt.secret);
    global.fetch = async (url, opts) => {
      if (String(url).startsWith('http://127.0.0.1:')) {
        return originalFetch(url, opts);
      }
      throw new Error('ECONNREFUSED');
    };
    const proxyRes = await originalFetch(`${base}/api/hotspots/space-time`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ timeStep: '1D' }),
    });
    assert.equal(proxyRes.status, 503);
    const proxyJson = await proxyRes.json();
    assert.match(proxyJson.error, /unavailable/i);
  } finally {
    global.fetch = originalFetch;
    await new Promise((resolve) => server.close(resolve));
  }
});

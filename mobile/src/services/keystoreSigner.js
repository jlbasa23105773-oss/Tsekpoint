function getNativeBridge() {
  try {
    const rn = require('react-native');
    return rn?.NativeModules?.TsekpointKeystore || null;
  } catch {
    return null;
  }
}

/**
 * Must match backend/src/utils/cryptoVerify.js -> buildCanonicalCitationPayload byte-for-byte.
 */
function buildCanonicalCitationPayload(citation) {
  const violationIds = Array.isArray(citation.violationIds)
    ? [...citation.violationIds].map(Number).sort((a, b) => a - b).join(',')
    : '';

  const fields = [
    citation.citationUuid || '',
    citation.deviceId || '',
    String(citation.enforcerId ?? ''),
    (citation.violatorName || '').trim(),
    (citation.licenseNumber || '').trim().toUpperCase(),
    (citation.plateNumber || '').trim().toUpperCase(),
    (citation.barangay || '').trim(),
    citation.apprehendedAtPst || '',
    violationIds,
  ];

  return fields.join('|');
}

/**
 * Signs a citation record using an ECDSA P-256 private key stored inside Android Keystore.
 * Requires the native Kotlin/Java module `TsekpointKeystore` on Android.
 */
async function signCitationWithKeystore(citation) {
  const canonical = buildCanonicalCitationPayload(citation);
  const nativeBridge = getNativeBridge();
  if (!nativeBridge || typeof nativeBridge.signPayload !== 'function') {
    throw new Error('Android Keystore native module (TsekpointKeystore) is not linked');
  }
  return nativeBridge.signPayload(canonical);
}

async function getOrCreateDevicePublicKeyPem() {
  const nativeBridge = getNativeBridge();
  if (!nativeBridge || typeof nativeBridge.getOrCreatePublicKeyPem !== 'function') {
    throw new Error('Android Keystore native module (TsekpointKeystore) is not linked');
  }
  return nativeBridge.getOrCreatePublicKeyPem();
}

module.exports = {
  buildCanonicalCitationPayload,
  signCitationWithKeystore,
  getOrCreateDevicePublicKeyPem,
};

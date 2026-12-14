const crypto = require('crypto');

/**
 * Builds the deterministic canonical string signed on the Android device
 * using the Android Keystore private key at the moment the citation is saved.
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
 * Verifies a base64-encoded SHA256 signature against a PEM public key.
 * Returns { valid: boolean, reason: string | null }.
 */
function verifyCitationSignature(citation, signatureBase64, publicKeyPem) {
  if (!publicKeyPem) {
    return { valid: false, reason: 'MISSING_DEVICE_PUBLIC_KEY' };
  }
  if (!signatureBase64) {
    return { valid: false, reason: 'MISSING_SIGNATURE' };
  }

  try {
    const payload = buildCanonicalCitationPayload(citation);
    const verifier = crypto.createVerify('SHA256');
    verifier.update(payload, 'utf8');
    verifier.end();

    const isValid = verifier.verify(publicKeyPem, signatureBase64, 'base64');
    return {
      valid: isValid,
      reason: isValid ? null : 'INVALID_SIGNATURE',
    };
  } catch (_err) {
    return { valid: false, reason: 'SIGNATURE_VERIFICATION_ERROR' };
  }
}

module.exports = {
  buildCanonicalCitationPayload,
  verifyCitationSignature,
};

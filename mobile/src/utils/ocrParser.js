/**
 * Assistive OCR Post-Processing Parser for Philippine Driver's Licenses and LTO OR/CR.
 * Extracts the 5 thesis Table 2 fields:
 *   - name
 *   - licenseNumber
 *   - address
 *   - plateNumber
 *   - dateOfBirth
 *
 * Output is ALWAYS presented on an editable verification screen for enforcer confirmation.
 */
function parseIdOcrText(rawText = '') {
  const lines = String(rawText)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const joined = lines.join('\n');

  // Philippine Driver's License format e.g. A01-23-456789 or N02-19-123456
  const licenseMatch = joined.match(/\b([A-Z]\d{2}[-\s]?\d{2}[-\s]?\d{6})\b/i);
  const licenseNumber = licenseMatch
    ? licenseMatch[1].toUpperCase().replace(/\s+/g, '-')
    : '';

  // Philippine Vehicle Plate patterns: ABC 1234, ABC 123, 1234 AB, 123 ABC
  const plateLabelMatch = joined.match(/PLATE\s*(?:NO\.?|NUMBER)?\s*[:\-]?\s*([A-Z0-9]{2,4}[-\s]?[A-Z0-9]{2,4})/i);
  const plateFallbackMatch = joined.match(/\b([A-Z]{2,3}[-\s]?\d{3,4}|\d{3,4}[-\s]?[A-Z]{2,3})\b/);
  const plateNumber = (plateLabelMatch?.[1] || plateFallbackMatch?.[1] || '').toUpperCase().trim();

  // Date of birth: YYYY/MM/DD, YYYY-MM-DD, MM/DD/YYYY, DD/MM/YYYY near BIRTH or standalone
  const dobLabelMatch = joined.match(/(?:DATE\s*OF\s*BIRTH|BIRTH\s*DATE|DOB)\s*[:\-]?\s*(\d{4}[\/\-]\d{2}[\/\-]\d{2}|\d{2}[\/\-]\d{2}[\/\-]\d{4})/i);
  const dobFallbackMatch = joined.match(/\b((?:19|20)\d{2}[\/\-](?:0[1-9]|1[0-2])[\/\-](?:0[1-9]|[12]\d|3[01]))\b/);
  const rawDob = dobLabelMatch?.[1] || dobFallbackMatch?.[1] || '';
  const dateOfBirth = normalizeDateToIso(rawDob);

  // Name: labeled "Name:" or "Last Name, First Name, Middle Name" header followed by value line
  let name = '';
  const nameLabelIdx = lines.findIndex((l) => /^(?:NAME\b|LAST\s*NAME.*FIRST\s*NAME)/i.test(l));
  if (nameLabelIdx !== -1) {
    const inline = lines[nameLabelIdx]
      .replace(/^(?:NAME|LAST\s*NAME(?:,\s*FIRST\s*NAME)?(?:,\s*MIDDLE\s*NAME)?)\s*[:\-]?\s*/i, '')
      .trim();
    name = inline || lines[nameLabelIdx + 1] || '';
  } else {
    const commaName = lines.find((l) => /^[A-Z][A-Z\s.'-]+,\s*[A-Z][A-Z\s.'-]+$/.test(l));
    name = commaName || '';
  }

  // Address: labeled "Address:" or line containing Pangasinan / La Union / Barangay / St.
  let address = '';
  const addrIdx = lines.findIndex((l) => /^ADDRESS\b/i.test(l));
  if (addrIdx !== -1) {
    const inline = lines[addrIdx].replace(/^ADDRESS\s*[:\-]?\s*/i, '').trim();
    address = inline || lines[addrIdx + 1] || '';
  } else {
    const addrLine = lines.find((l) =>
      /(?:SAN FABIAN|PANGASINAN|LA UNION|BRGY\.?|BARANGAY|PUROK|STREET|ST\.?)/i.test(l)
    );
    address = addrLine || '';
  }

  return {
    name: name.trim(),
    licenseNumber,
    address: address.trim(),
    plateNumber,
    dateOfBirth,
  };
}

function normalizeDateToIso(value) {
  if (!value) return '';
  const cleaned = value.replace(/\//g, '-').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) {
    return cleaned;
  }
  const mdy = cleaned.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (mdy) {
    return `${mdy[3]}-${mdy[1]}-${mdy[2]}`;
  }
  return cleaned;
}

module.exports = { parseIdOcrText, normalizeDateToIso };

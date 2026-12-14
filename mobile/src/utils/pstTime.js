const PST_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * Generates an RFC 4122 v4 UUID once on the device when saving a citation.
 */
function generateUuidV4() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Generates read-only apprehension timestamp in Philippine Standard Time (+08:00).
 */
function nowPstIso(date = new Date()) {
  const d = new Date(date.getTime() + PST_OFFSET_MS);
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}.` +
    `${pad(d.getUTCMilliseconds(), 3)}+08:00`
  );
}

module.exports = { generateUuidV4, nowPstIso };

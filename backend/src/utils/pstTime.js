const PST_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * Formats a Date into an ISO-8601 string in Philippine Standard Time (+08:00).
 */
function formatPstIso(date = new Date()) {
  const d = new Date(date.getTime() + PST_OFFSET_MS);
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  const year = d.getUTCFullYear();
  const month = pad(d.getUTCMonth() + 1);
  const day = pad(d.getUTCDate());
  const hour = pad(d.getUTCHours());
  const min = pad(d.getUTCMinutes());
  const sec = pad(d.getUTCSeconds());
  const ms = pad(d.getUTCMilliseconds(), 3);
  return `${year}-${month}-${day}T${hour}:${min}:${sec}.${ms}+08:00`;
}

/**
 * Converts a Date to MySQL DATETIME(3) UTC string ('YYYY-MM-DD HH:MM:SS.mmm').
 */
function toMysqlUtcDatetime(date) {
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  return (
    `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ` +
    `${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}.` +
    `${pad(date.getUTCMilliseconds(), 3)}`
  );
}

/**
 * Computes signed clock drift in seconds: deviceTime - serverTime.
 * Positive means the device clock is ahead of the server clock.
 */
function computeClockDriftSeconds(deviceTimestampIso, serverDate = new Date()) {
  const deviceMs = Date.parse(deviceTimestampIso);
  if (Number.isNaN(deviceMs)) {
    return null;
  }
  return Math.round((deviceMs - serverDate.getTime()) / 1000);
}

module.exports = {
  formatPstIso,
  toMysqlUtcDatetime,
  computeClockDriftSeconds,
};

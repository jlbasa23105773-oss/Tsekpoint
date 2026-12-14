/**
 * Records field-level administrator changes to the immutable audit_logs table.
 */
async function recordAuditEntries(conn, { citationId, adminId, changes, reason, actionType = 'UPDATE' }) {
  if (!changes || changes.length === 0) return;

  const sql = `
    INSERT INTO audit_logs (citation_id, admin_id, action_type, field_name, old_value, new_value, reason)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `;

  for (const change of changes) {
    await conn.execute(sql, [
      citationId,
      adminId,
      actionType,
      change.field,
      change.oldValue === undefined || change.oldValue === null ? null : String(change.oldValue),
      change.newValue === undefined || change.newValue === null ? null : String(change.newValue),
      reason || null,
    ]);
  }
}

module.exports = { recordAuditEntries };

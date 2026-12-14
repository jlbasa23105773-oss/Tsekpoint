const express = require('express');
const { pool, withTransaction } = require('../config/db');
const env = require('../config/env');
const { authenticate, requireRole } = require('../middleware/auth');
const { createHttpError } = require('../middleware/errorHandler');
const { recordAuditEntries } = require('../services/auditService');
const { toMysqlUtcDatetime } = require('../utils/pstTime');

const router = express.Router();

router.use(authenticate, requireRole('police_admin', 'treasurer'));

router.get('/', async (req, res, next) => {
  try {
    const {
      paymentStatus,
      reviewStatus,
      barangay,
      search,
      fromDate,
      toDate,
      limit = 50,
      offset = 0,
    } = req.query;

    const conditions = [];
    const params = [];

    if (paymentStatus) {
      if (paymentStatus === 'overdue') {
        conditions.push("c.payment_status IN ('unpaid', 'overdue_lto') AND COALESCE(c.extended_due_at, c.due_at) < UTC_TIMESTAMP()");
      } else {
        conditions.push('c.payment_status = ?');
        params.push(paymentStatus);
      }
    }
    if (reviewStatus) {
      conditions.push('c.review_status = ?');
      params.push(reviewStatus);
    }
    if (barangay) {
      conditions.push('c.barangay = ?');
      params.push(barangay);
    }
    if (search) {
      conditions.push('(c.violator_name LIKE ? OR c.license_number LIKE ? OR c.plate_number LIKE ? OR c.ticket_number LIKE ?)');
      const term = `%${search.trim()}%`;
      params.push(term, term, term, term);
    }
    if (fromDate) {
      conditions.push('DATE(CONVERT_TZ(c.apprehended_at_utc, "+00:00", "+08:00")) >= ?');
      params.push(fromDate);
    }
    if (toDate) {
      conditions.push('DATE(CONVERT_TZ(c.apprehended_at_utc, "+00:00", "+08:00")) <= ?');
      params.push(toDate);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const safeLimit = Math.min(Math.max(Number.parseInt(limit, 10) || 50, 1), 200);
    const safeOffset = Math.max(Number.parseInt(offset, 10) || 0, 0);

    const [rows] = await pool.execute(
      `SELECT c.id, c.citation_uuid, c.ticket_number, c.violator_name, c.license_number,
              c.plate_number, c.vehicle_type, c.barangay, c.place_details,
              c.latitude, c.longitude, c.apprehended_at_pst,
              c.server_received_at, c.clock_drift_seconds, c.signature_valid,
              c.review_status, c.flag_reason, c.total_fine, c.payment_status,
              c.due_at, c.extended_due_at, c.official_receipt_no, c.paid_at,
              u.full_name AS enforcer_name,
              GROUP_CONCAT(ci.violation_name_snapshot SEPARATOR ', ') AS violations_summary
       FROM citations c
       JOIN users u ON u.id = c.enforcer_id
       LEFT JOIN citation_items ci ON ci.citation_id = c.id
       ${whereClause}
       GROUP BY c.id
       ORDER BY c.apprehended_at_utc DESC
       LIMIT ? OFFSET ?`,
      [...params, safeLimit, safeOffset]
    );

    const [[{ total }]] = await pool.execute(
      `SELECT COUNT(*) AS total FROM citations c ${whereClause}`,
      params
    );

    res.json({ citations: rows, total, limit: safeLimit, offset: safeOffset });
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const citationId = Number.parseInt(req.params.id, 10);
    const [rows] = await pool.execute(
      `SELECT c.*, u.full_name AS enforcer_name, u.badge_or_employee_no AS enforcer_badge,
              v.full_name AS verified_by_name, r.full_name AS reviewed_by_name
       FROM citations c
       JOIN users u ON u.id = c.enforcer_id
       LEFT JOIN users v ON v.id = c.verified_by
       LEFT JOIN users r ON r.id = c.reviewed_by
       WHERE c.id = ? LIMIT 1`,
      [citationId]
    );

    if (rows.length === 0) {
      throw createHttpError(404, 'Citation not found');
    }

    const [items] = await pool.execute(
      'SELECT id, violation_id, violation_name_snapshot, fine_at_issuance FROM citation_items WHERE citation_id = ?',
      [citationId]
    );

    const [auditLogs] = await pool.execute(
      `SELECT a.*, u.full_name AS admin_name
       FROM audit_logs a
       JOIN users u ON u.id = a.admin_id
       WHERE a.citation_id = ?
       ORDER BY a.created_at DESC`,
      [citationId]
    );

    res.json({ citation: rows[0], items, auditLogs });
  } catch (err) {
    next(err);
  }
});

/**
 * Police Admin correction of citation fields with mandatory immutable audit logging.
 */
router.patch('/:id', requireRole('police_admin'), async (req, res, next) => {
  try {
    const citationId = Number.parseInt(req.params.id, 10);
    const { reason, ...updates } = req.body || {};

    if (!reason || String(reason).trim().length < 3) {
      throw createHttpError(400, 'A correction reason is required for the audit log');
    }

    const editableMap = {
      violatorName: 'violator_name',
      address: 'address',
      licenseNumber: 'license_number',
      plateNumber: 'plate_number',
      dateOfBirth: 'date_of_birth',
      vehicleType: 'vehicle_type',
      barangay: 'barangay',
      placeDetails: 'place_details',
      apprehendedAtPst: 'apprehended_at_pst',
    };

    const result = await withTransaction(async (conn) => {
      const [rows] = await conn.execute('SELECT * FROM citations WHERE id = ? LIMIT 1 FOR UPDATE', [citationId]);
      if (rows.length === 0) {
        throw createHttpError(404, 'Citation not found');
      }
      const current = rows[0];

      const setClauses = [];
      const values = [];
      const changes = [];

      for (const [apiKey, dbCol] of Object.entries(editableMap)) {
        if (Object.prototype.hasOwnProperty.call(updates, apiKey)) {
          let newVal = updates[apiKey];
          if (apiKey === 'licenseNumber' || apiKey === 'plateNumber') {
            newVal = String(newVal || '').trim().toUpperCase();
          } else if (typeof newVal === 'string') {
            newVal = newVal.trim();
          }

          const oldVal = current[dbCol];
          if (String(oldVal ?? '') !== String(newVal ?? '')) {
            setClauses.push(`${dbCol} = ?`);
            values.push(newVal);
            changes.push({ field: dbCol, oldValue: oldVal, newValue: newVal });

            if (apiKey === 'apprehendedAtPst') {
              const parsed = new Date(newVal);
              if (Number.isNaN(parsed.getTime())) {
                throw createHttpError(400, 'Invalid apprehendedAtPst timestamp');
              }
              setClauses.push('apprehended_at_utc = ?');
              values.push(toMysqlUtcDatetime(parsed));
            }
          }
        }
      }

      if (changes.length === 0) {
        return { updated: false, changes: [] };
      }

      await conn.execute(
        `UPDATE citations SET ${setClauses.join(', ')} WHERE id = ?`,
        [...values, citationId]
      );

      await recordAuditEntries(conn, {
        citationId,
        adminId: req.user.id,
        changes,
        reason: reason.trim(),
        actionType: 'ADMIN_EDIT',
      });

      return { updated: true, changes };
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * Resolves a flagged citation (clock drift or invalid signature) after police admin review.
 */
router.post('/:id/resolve-review', requireRole('police_admin'), async (req, res, next) => {
  try {
    const citationId = Number.parseInt(req.params.id, 10);
    const { reason } = req.body || {};
    if (!reason || String(reason).trim().length < 3) {
      throw createHttpError(400, 'Review resolution note is required');
    }

    await withTransaction(async (conn) => {
      const [rows] = await conn.execute('SELECT review_status FROM citations WHERE id = ? LIMIT 1 FOR UPDATE', [citationId]);
      if (rows.length === 0) {
        throw createHttpError(404, 'Citation not found');
      }

      await conn.execute(
        "UPDATE citations SET review_status = 'resolved', reviewed_by = ?, reviewed_at = UTC_TIMESTAMP() WHERE id = ?",
        [req.user.id, citationId]
      );

      await recordAuditEntries(conn, {
        citationId,
        adminId: req.user.id,
        changes: [{ field: 'review_status', oldValue: rows[0].review_status, newValue: 'resolved' }],
        reason: reason.trim(),
        actionType: 'RESOLVE_FLAG',
      });
    });

    res.json({ status: 'resolved', citationId });
  } catch (err) {
    next(err);
  }
});

/**
 * Web-only payment verification performed exclusively by Municipal Treasurer's Office personnel.
 */
router.post('/:id/verify-payment', requireRole('treasurer'), async (req, res, next) => {
  try {
    const citationId = Number.parseInt(req.params.id, 10);
    const { officialReceiptNo, paidAmount } = req.body || {};

    if (!officialReceiptNo || String(officialReceiptNo).trim().length === 0) {
      throw createHttpError(400, 'officialReceiptNo is required');
    }

    const result = await withTransaction(async (conn) => {
      const [rows] = await conn.execute(
        'SELECT id, total_fine, payment_status FROM citations WHERE id = ? LIMIT 1 FOR UPDATE',
        [citationId]
      );
      if (rows.length === 0) {
        throw createHttpError(404, 'Citation not found');
      }

      const citation = rows[0];
      if (citation.payment_status === 'paid') {
        throw createHttpError(409, 'Citation is already marked as paid');
      }

      const amount = paidAmount !== undefined ? Number(paidAmount) : Number(citation.total_fine);
      if (!Number.isFinite(amount) || amount < Number(citation.total_fine)) {
        throw createHttpError(400, `paidAmount must be at least ${citation.total_fine}`);
      }

      await conn.execute(
        `UPDATE citations
         SET payment_status = 'paid',
             official_receipt_no = ?,
             paid_amount = ?,
             paid_at = UTC_TIMESTAMP(),
             verified_by = ?
         WHERE id = ?`,
        [officialReceiptNo.trim(), amount.toFixed(2), req.user.id, citationId]
      );

      await recordAuditEntries(conn, {
        citationId,
        adminId: req.user.id,
        changes: [
          { field: 'payment_status', oldValue: citation.payment_status, newValue: 'paid' },
          { field: 'official_receipt_no', oldValue: null, newValue: officialReceiptNo.trim() },
        ],
        reason: 'Payment verified at Municipal Treasurer Office',
        actionType: 'VERIFY_PAYMENT',
      });

      return { status: 'paid', citationId, officialReceiptNo: officialReceiptNo.trim(), paidAmount: amount };
    });

    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * Extends payment deadline from standard 3 days up to 7 days (1 week), per San Fabian practice.
 */
router.post('/:id/extend-deadline', requireRole('treasurer', 'police_admin'), async (req, res, next) => {
  try {
    const citationId = Number.parseInt(req.params.id, 10);
    const { reason } = req.body || {};

    await withTransaction(async (conn) => {
      const [rows] = await conn.execute(
        'SELECT apprehended_at_utc, due_at, extended_due_at, payment_status FROM citations WHERE id = ? LIMIT 1 FOR UPDATE',
        [citationId]
      );
      if (rows.length === 0) {
        throw createHttpError(404, 'Citation not found');
      }
      if (rows[0].payment_status === 'paid') {
        throw createHttpError(409, 'Cannot extend deadline for a paid citation');
      }

      await conn.execute(
        'UPDATE citations SET extended_due_at = DATE_ADD(apprehended_at_utc, INTERVAL ? DAY) WHERE id = ?',
        [env.paymentExtendedDays, citationId]
      );

      await recordAuditEntries(conn, {
        citationId,
        adminId: req.user.id,
        changes: [
          {
            field: 'extended_due_at',
            oldValue: rows[0].extended_due_at,
            newValue: `+${env.paymentExtendedDays} days from apprehension`,
          },
        ],
        reason: reason || 'Extended payment grace period up to 1 week',
        actionType: 'EXTEND_DEADLINE',
      });
    });

    res.json({ status: 'extended', citationId, maxDays: env.paymentExtendedDays });
  } catch (err) {
    next(err);
  }
});

module.exports = router;

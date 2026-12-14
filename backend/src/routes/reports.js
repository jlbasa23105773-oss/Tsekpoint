const express = require('express');
const PDFDocument = require('pdfkit');
const { pool } = require('../config/db');
const { authenticate, requireRole } = require('../middleware/auth');
const { formatPstIso } = require('../utils/pstTime');
const { generateCitationTicketPdf } = require('../services/ticketPdf');

const router = express.Router();

router.use(authenticate, requireRole('police_admin', 'treasurer'));

function buildReportFilters(query) {
  const conditions = [];
  const params = [];

  if (query.paymentStatus === 'overdue') {
    conditions.push("c.payment_status IN ('unpaid', 'overdue_lto') AND COALESCE(c.extended_due_at, c.due_at) < UTC_TIMESTAMP()");
  } else if (query.paymentStatus) {
    conditions.push('c.payment_status = ?');
    params.push(query.paymentStatus);
  }
  if (query.barangay) {
    conditions.push('c.barangay = ?');
    params.push(query.barangay);
  }
  if (query.fromDate) {
    conditions.push('DATE(CONVERT_TZ(c.apprehended_at_utc, "+00:00", "+08:00")) >= ?');
    params.push(query.fromDate);
  }
  if (query.toDate) {
    conditions.push('DATE(CONVERT_TZ(c.apprehended_at_utc, "+00:00", "+08:00")) <= ?');
    params.push(query.toDate);
  }

  return {
    whereClause: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    params,
  };
}

/**
 * Compiles unpaid violators past their 3-day (or extended) deadline for LTO submission.
 */
router.get('/lto-unpaid', async (_req, res, next) => {
  try {
    const [rows] = await pool.execute(
      `SELECT c.id, c.ticket_number, c.violator_name, c.license_number, c.plate_number,
              c.vehicle_type, c.barangay, c.apprehended_at_pst,
              COALESCE(c.extended_due_at, c.due_at) AS effective_due_at,
              c.total_fine, c.payment_status,
              GROUP_CONCAT(ci.violation_name_snapshot SEPARATOR ', ') AS violations
       FROM citations c
       LEFT JOIN citation_items ci ON ci.citation_id = c.id
       WHERE c.payment_status IN ('unpaid', 'overdue_lto')
         AND COALESCE(c.extended_due_at, c.due_at) < UTC_TIMESTAMP()
       GROUP BY c.id
       ORDER BY c.apprehended_at_utc ASC`
    );

    res.json({
      generatedAtPst: formatPstIso(),
      count: rows.length,
      unpaidViolators: rows,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Generates a PDF report containing apprehended violators and their corresponding violations.
 */
router.get('/pdf', async (req, res, next) => {
  try {
    const { whereClause, params } = buildReportFilters(req.query);
    const [rows] = await pool.execute(
      `SELECT c.ticket_number, c.violator_name, c.license_number, c.plate_number,
              c.barangay, c.apprehended_at_pst, c.total_fine, c.payment_status,
              GROUP_CONCAT(ci.violation_name_snapshot SEPARATOR ', ') AS violations
       FROM citations c
       LEFT JOIN citation_items ci ON ci.citation_id = c.id
       ${whereClause}
       GROUP BY c.id
       ORDER BY c.apprehended_at_utc DESC`,
      params
    );

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'inline; filename="tsekpoint-citation-report.pdf"');

    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    doc.pipe(res);

    doc.fontSize(14).text('MUNICIPALITY OF SAN FABIAN — TSEKPOINT DIGITAL CITATION REPORT', { align: 'center' });
    doc.moveDown(0.3);
    doc.fontSize(9).text(`Generated: ${formatPstIso()} | Records: ${rows.length}`, { align: 'center' });
    doc.moveDown(1);

    let totalFines = 0;
    rows.forEach((row, idx) => {
      totalFines += Number(row.total_fine || 0);
      if (doc.y > 730) {
        doc.addPage();
      }
      doc.fontSize(10).text(
        `${idx + 1}. ${row.violator_name} (${row.ticket_number}) — [${row.payment_status.toUpperCase()}] PHP ${Number(row.total_fine).toFixed(2)}`
      );
      doc.fontSize(8.5).text(
        `   License: ${row.license_number} | Plate: ${row.plate_number} | Brgy: ${row.barangay} | Date: ${row.apprehended_at_pst}`
      );
      doc.fontSize(8.5).text(`   Violations: ${row.violations || 'N/A'}`);
      doc.moveDown(0.5);
    });

    doc.moveDown(0.5);
    doc.fontSize(11).text(`Total Assessed Fines: PHP ${totalFines.toFixed(2)}`, { align: 'right' });

    doc.end();
  } catch (err) {
    next(err);
  }
});

/**
 * Generates an official full-page A4 citation ticket PDF for a specific citation ID.
 */
router.get('/ticket/:id', async (req, res, next) => {
  try {
    const citationId = Number.parseInt(req.params.id, 10);
    const [rows] = await pool.execute(
      `SELECT c.*, u.full_name AS enforcer_name, u.badge_or_employee_no AS enforcer_badge_no
       FROM citations c
       JOIN users u ON u.id = c.enforcer_id
       WHERE c.id = ? LIMIT 1`,
      [citationId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Citation not found' });
    }

    const citation = rows[0];
    const [violations] = await pool.execute(
      'SELECT violation_name_snapshot FROM citation_items WHERE citation_id = ?',
      [citationId]
    );
    citation.violations = violations;

    const pdfBuffer = await generateCitationTicketPdf(citation);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="citation-ticket-${citation.ticket_number}.pdf"`);
    res.send(pdfBuffer);
  } catch (err) {
    next(err);
  }
});

module.exports = router;

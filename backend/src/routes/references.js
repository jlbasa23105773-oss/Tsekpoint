const express = require('express');
const { pool } = require('../config/db');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

/**
 * Returns active violations and fines (Appendix C) for mobile SQLite caching and web dropdowns.
 */
router.get('/violations', authenticate, async (_req, res, next) => {
  try {
    const [rows] = await pool.execute(
      'SELECT id, code, violation_name, fine_amount, updated_at FROM violations_ref WHERE is_active = 1 ORDER BY id ASC'
    );
    res.json({ violations: rows });
  } catch (err) {
    next(err);
  }
});

module.exports = router;

const express = require('express');
const { pool, withTransaction } = require('../config/db');
const { authenticate, requireRole } = require('../middleware/auth');
const { createHttpError } = require('../middleware/errorHandler');
const { syncSingleCitationTx } = require('../services/citationService');

const router = express.Router();

/**
 * Idempotent single-citation upload endpoint for the offline-first mobile app.
 * Records are uploaded one by one so a single failure never blocks other queued records.
 */
router.post('/citations', authenticate, requireRole('enforcer'), async (req, res, next) => {
  try {
    const [users] = await pool.execute(
      'SELECT id, username, full_name, device_id, device_public_key FROM users WHERE id = ? LIMIT 1',
      [req.user.id]
    );

    if (users.length === 0) {
      throw createHttpError(404, 'Enforcer account not found');
    }

    const enforcerUser = users[0];
    const result = await withTransaction((conn) =>
      syncSingleCitationTx(conn, {
        payload: req.body || {},
        enforcerUser,
        serverNow: new Date(),
      })
    );

    res.status(result.duplicate ? 200 : 201).json({
      status: result.duplicate ? 'already_synced' : 'synced',
      ...result,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;

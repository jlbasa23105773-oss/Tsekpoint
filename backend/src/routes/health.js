const express = require('express');
const { pool } = require('../config/db');
const { formatPstIso } = require('../utils/pstTime');

const router = express.Router();

router.get('/health', async (_req, res, next) => {
  try {
    await pool.query('SELECT 1');
    res.json({
      status: 'ok',
      service: 'tsekpoint-backend',
      database: 'connected',
      serverTimeUtc: new Date().toISOString(),
      serverTimePst: formatPstIso(),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/sync/server-time', (_req, res) => {
  const now = new Date();
  res.json({
    serverTimeUtc: now.toISOString(),
    serverTimePst: formatPstIso(now),
    epochMs: now.getTime(),
  });
});

module.exports = router;

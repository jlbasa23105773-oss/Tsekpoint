const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { pool } = require('../config/db');
const env = require('../config/env');
const { authenticate, requireRole } = require('../middleware/auth');
const { createHttpError } = require('../middleware/errorHandler');

const router = express.Router();

router.post('/login', async (req, res, next) => {
  try {
    const { username, password } = req.body || {};
    if (!username || !password) {
      throw createHttpError(400, 'username and password are required');
    }

    const [rows] = await pool.execute(
      `SELECT id, username, password_hash, full_name, role, badge_or_employee_no, device_id, is_active
       FROM users WHERE username = ? LIMIT 1`,
      [username.trim()]
    );

    if (rows.length === 0) {
      throw createHttpError(401, 'Invalid username or password');
    }

    const user = rows[0];
    if (!user.is_active) {
      throw createHttpError(403, 'Account is deactivated');
    }

    const match = await bcrypt.compare(password, user.password_hash);
    if (!match) {
      throw createHttpError(401, 'Invalid username or password');
    }

    const token = jwt.sign(
      {
        id: user.id,
        username: user.username,
        role: user.role,
        fullName: user.full_name,
      },
      env.jwt.secret,
      { expiresIn: env.jwt.expiresIn }
    );

    res.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        fullName: user.full_name,
        role: user.role,
        badgeOrEmployeeNo: user.badge_or_employee_no,
        deviceId: user.device_id,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.get('/me', authenticate, async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      `SELECT id, username, full_name, role, badge_or_employee_no, device_id,
              (device_public_key IS NOT NULL) AS hasDeviceKey
       FROM users WHERE id = ? LIMIT 1`,
      [req.user.id]
    );
    if (rows.length === 0) {
      throw createHttpError(404, 'User not found');
    }
    res.json({ user: rows[0] });
  } catch (err) {
    next(err);
  }
});

/**
 * Registers the Android Keystore public key for an enforcer's handheld device
 * so synced citations can be cryptographically verified on the server.
 */
router.post('/register-device-key', authenticate, requireRole('enforcer'), async (req, res, next) => {
  try {
    const { deviceId, publicKeyPem } = req.body || {};
    if (!deviceId || !publicKeyPem || !String(publicKeyPem).includes('BEGIN PUBLIC KEY')) {
      throw createHttpError(400, 'Valid deviceId and PEM-encoded publicKeyPem are required');
    }

    await pool.execute(
      'UPDATE users SET device_id = ?, device_public_key = ? WHERE id = ?',
      [deviceId.trim(), publicKeyPem.trim(), req.user.id]
    );

    res.json({
      status: 'registered',
      deviceId: deviceId.trim(),
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;

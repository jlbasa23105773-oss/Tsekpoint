const express = require('express');
const bcrypt = require('bcryptjs');
const { pool } = require('../config/db');
const { authenticate, requireRole } = require('../middleware/auth');
const { createHttpError } = require('../middleware/errorHandler');

const router = express.Router();

router.use(authenticate, requireRole('police_admin'));

router.get('/users', async (_req, res, next) => {
  try {
    const [rows] = await pool.execute(
      `SELECT id, username, full_name, role, badge_or_employee_no, device_id,
              (device_public_key IS NOT NULL) AS has_device_key, is_active, created_at
       FROM users ORDER BY id ASC`
    );
    res.json({ users: rows });
  } catch (err) {
    next(err);
  }
});

router.post('/users', async (req, res, next) => {
  try {
    const { username, password, fullName, role, badgeOrEmployeeNo = null } = req.body || {};
    if (!username || !password || !fullName || !['enforcer', 'police_admin', 'treasurer'].includes(role)) {
      throw createHttpError(400, 'username, password, fullName, and valid role are required');
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const [result] = await pool.execute(
      `INSERT INTO users (username, password_hash, full_name, role, badge_or_employee_no)
       VALUES (?, ?, ?, ?, ?)`,
      [username.trim(), passwordHash, fullName.trim(), role, badgeOrEmployeeNo]
    );

    res.status(201).json({ id: result.insertId, username: username.trim(), role });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return next(createHttpError(409, 'Username already exists'));
    }
    return next(err);
  }
});

router.patch('/users/:id', async (req, res, next) => {
  try {
    const userId = Number.parseInt(req.params.id, 10);
    const { fullName, role, badgeOrEmployeeNo, isActive, resetPassword } = req.body || {};

    const fields = [];
    const values = [];

    if (fullName !== undefined) {
      fields.push('full_name = ?');
      values.push(String(fullName).trim());
    }
    if (role !== undefined) {
      if (!['enforcer', 'police_admin', 'treasurer'].includes(role)) {
        throw createHttpError(400, 'Invalid role');
      }
      fields.push('role = ?');
      values.push(role);
    }
    if (badgeOrEmployeeNo !== undefined) {
      fields.push('badge_or_employee_no = ?');
      values.push(badgeOrEmployeeNo);
    }
    if (isActive !== undefined) {
      fields.push('is_active = ?');
      values.push(isActive ? 1 : 0);
    }
    if (resetPassword) {
      fields.push('password_hash = ?');
      values.push(await bcrypt.hash(resetPassword, 10));
    }

    if (fields.length === 0) {
      throw createHttpError(400, 'No valid fields provided for update');
    }

    await pool.execute(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`, [...values, userId]);
    res.json({ status: 'updated', userId });
  } catch (err) {
    next(err);
  }
});

router.post('/violations', async (req, res, next) => {
  try {
    const { code, violationName, fineAmount } = req.body || {};
    const fine = Number(fineAmount);
    if (!code || !violationName || !Number.isFinite(fine) || fine < 0) {
      throw createHttpError(400, 'Valid code, violationName, and fineAmount are required');
    }

    const [result] = await pool.execute(
      'INSERT INTO violations_ref (code, violation_name, fine_amount) VALUES (?, ?, ?)',
      [code.trim().toUpperCase(), violationName.trim(), fine.toFixed(2)]
    );

    res.status(201).json({ id: result.insertId, code: code.trim().toUpperCase(), violationName: violationName.trim(), fineAmount: fine });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return next(createHttpError(409, 'Violation code or name already exists'));
    }
    return next(err);
  }
});

router.patch('/violations/:id', async (req, res, next) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    const { violationName, fineAmount, isActive } = req.body || {};
    const fields = [];
    const values = [];

    if (violationName !== undefined) {
      fields.push('violation_name = ?');
      values.push(String(violationName).trim());
    }
    if (fineAmount !== undefined) {
      const fine = Number(fineAmount);
      if (!Number.isFinite(fine) || fine < 0) throw createHttpError(400, 'Invalid fineAmount');
      fields.push('fine_amount = ?');
      values.push(fine.toFixed(2));
    }
    if (isActive !== undefined) {
      fields.push('is_active = ?');
      values.push(isActive ? 1 : 0);
    }

    if (fields.length === 0) throw createHttpError(400, 'No fields to update');

    await pool.execute(`UPDATE violations_ref SET ${fields.join(', ')} WHERE id = ?`, [...values, id]);
    res.json({ status: 'updated', id });
  } catch (err) {
    next(err);
  }
});

module.exports = router;

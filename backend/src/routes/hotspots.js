const express = require('express');
const { pool } = require('../config/db');
const { authenticate, requireRole } = require('../middleware/auth');
const { createHttpError } = require('../middleware/errorHandler');

const router = express.Router();

router.use(authenticate, requireRole('police_admin', 'treasurer'));

// Python Hotspot Service URL
const PYTHON_HOTSPOT_URL = process.env.PYTHON_HOTSPOT_URL || 'http://localhost:8001';

/**
 * Proxy request to Python hotspot service with timeout and clean 503 handling.
 */
async function proxyToPythonService(endpoint, body, timeoutMs = 30000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${PYTHON_HOTSPOT_URL}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) {
      const errText = await response.text();
      throw createHttpError(502, `Hotspot service error (${response.status}): ${errText}`);
    }
    return await response.json();
  } catch (err) {
    if (err.status) throw err;
    const message =
      err.name === 'AbortError'
        ? 'Python hotspot service timed out'
        : `Python hotspot service unavailable (${err.message})`;
    console.error(`Python hotspot service error (${endpoint}):`, err.message);
    throw createHttpError(503, message);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Aggregates apprehension records spatially by San Fabian barangay
 * and temporally by hour-of-day (PST) and day-of-week for patrol planning.
 */
router.get('/', async (req, res, next) => {
  try {
    const { fromDate, toDate, violationId, barangay } = req.query;
    const conditions = [];
    const params = [];

    if (fromDate) {
      conditions.push('DATE(CONVERT_TZ(c.apprehended_at_utc, "+00:00", "+08:00")) >= ?');
      params.push(fromDate);
    }
    if (toDate) {
      conditions.push('DATE(CONVERT_TZ(c.apprehended_at_utc, "+00:00", "+08:00")) <= ?');
      params.push(toDate);
    }
    if (violationId) {
      conditions.push('EXISTS (SELECT 1 FROM citation_items ci WHERE ci.citation_id = c.id AND ci.violation_id = ?)');
      params.push(Number.parseInt(violationId, 10));
    }
    if (barangay) {
      conditions.push('c.barangay = ?');
      params.push(barangay);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [byBarangay] = await pool.execute(
      `SELECT c.barangay,
              COUNT(*) AS citation_count,
              SUM(c.total_fine) AS total_fines,
              AVG(c.latitude) AS avg_lat,
              AVG(c.longitude) AS avg_lng
       FROM citations c
       ${whereClause}
       GROUP BY c.barangay
       ORDER BY citation_count DESC`,
      params
    );

    const [byHourPst] = await pool.execute(
      `SELECT HOUR(CONVERT_TZ(c.apprehended_at_utc, "+00:00", "+08:00")) AS hour_pst,
              COUNT(*) AS citation_count
       FROM citations c
       ${whereClause}
       GROUP BY hour_pst
       ORDER BY hour_pst ASC`,
      params
    );

    const [byDayOfWeek] = await pool.execute(
      `SELECT DAYNAME(CONVERT_TZ(c.apprehended_at_utc, "+00:00", "+08:00")) AS day_name,
              DAYOFWEEK(CONVERT_TZ(c.apprehended_at_utc, "+00:00", "+08:00")) AS day_num,
              COUNT(*) AS citation_count
       FROM citations c
       ${whereClause}
       GROUP BY day_num, day_name
       ORDER BY day_num ASC`,
      params
    );

    const [points] = await pool.execute(
      `SELECT c.id, c.ticket_number, c.violator_name, c.barangay, c.place_details,
              c.latitude, c.longitude, c.apprehended_at_pst, c.total_fine
       FROM citations c
       ${whereClause ? `${whereClause} AND` : 'WHERE'} c.latitude IS NOT NULL AND c.longitude IS NOT NULL
       ORDER BY c.apprehended_at_utc DESC
       LIMIT 1000`,
      params
    );

    res.json({
      byBarangay,
      byHourPst,
      byDayOfWeek,
      geocodedPoints: points,
    });
  } catch (err) {
    next(err);
  }
});

/**
 * Space-Time Getis-Ord Gi* Analysis Endpoint
 * Detects spatio-temporal clusters of apprehensions with trend classification.
 * Forwarded to Python FastAPI microservice.
 */
router.post('/space-time', async (req, res, next) => {
  try {
    const {
      fromDate,
      toDate,
      violationId,
      barangay,
      timeStep = '1D',
      spatialBin = 'h3',
      h3Resolution = 8,
      spatialNeighbors = 8,
      temporalLags = 1,
      permutations = 999,
      alpha = 0.05,
    } = req.body || {};

    const payload = {
      from_date: fromDate || null,
      to_date: toDate || null,
      violation_id: violationId || null,
      barangay: barangay || null,
      time_step: timeStep,
      spatial_bin: spatialBin,
      h3_resolution: h3Resolution,
      spatial_neighbors: spatialNeighbors,
      temporal_lags: temporalLags,
      permutations: permutations,
      alpha: alpha,
    };

    const result = await proxyToPythonService('/api/hotspot/space-time', payload);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

/**
 * Standard Getis-Ord Gi* Spatial Hotspot Endpoint
 * Returns hotspots/coldspots for apprehension locations.
 * Forwarded to Python FastAPI microservice.
 */
router.post('/spatial', async (req, res, next) => {
  try {
    const {
      fromDate,
      toDate,
      violationId,
      barangay,
      spatialBin = 'h3',
      h3Resolution = 8,
      spatialNeighbors = 8,
      permutations = 999,
      alpha = 0.05,
    } = req.body || {};

    const payload = {
      from_date: fromDate || null,
      to_date: toDate || null,
      violation_id: violationId || null,
      barangay: barangay || null,
      time_step: '1D',
      spatial_bin: spatialBin,
      h3_resolution: h3Resolution,
      spatial_neighbors: spatialNeighbors,
      temporal_lags: 1,
      permutations: permutations,
      alpha: alpha,
    };

    const result = await proxyToPythonService('/api/hotspot/spatial', payload);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

module.exports = router;

const jwt = require('jsonwebtoken');
const env = require('../config/env');

/**
 * Verifies Bearer JWT token and attaches req.user = { id, username, role, fullName }.
 */
function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    const decoded = jwt.verify(token, env.jwt.secret);
    req.user = decoded;
    return next();
  } catch (_err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

/**
 * Restricts route access to one or more allowed roles.
 */
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: 'Forbidden: insufficient role permissions',
        requiredRoles: allowedRoles,
      });
    }
    return next();
  };
}

module.exports = { authenticate, requireRole };

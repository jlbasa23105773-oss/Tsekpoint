/**
 * Express centralized error handler returning consistent JSON error responses.
 */
function errorHandler(err, _req, res, _next) {
  if (res.headersSent) {
    return _next(err);
  }

  const status = Number.isInteger(err.statusCode)
    && err.statusCode >= 400
    && err.statusCode < 600
    ? err.statusCode
    : 500;
  const payload = {
    error: err.message || 'Internal Server Error',
  };
  if (err.details) {
    payload.details = err.details;
  }
  if (status >= 500) {
    console.error('[Tsekpoint Error]', err);
  }
  res.status(status).json(payload);
}

function createHttpError(statusCode, message, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (details) err.details = details;
  return err;
}

module.exports = { errorHandler, createHttpError };

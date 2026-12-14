require('dotenv').config();

const toInt = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const env = {
  port: toInt(process.env.PORT, 4000),
  nodeEnv: process.env.NODE_ENV || 'development',
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: toInt(process.env.DB_PORT, 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'tsekpoint_db',
  },
  jwt: {
    secret: process.env.JWT_SECRET || 'tsekpoint-dev-secret-change-me',
    expiresIn: process.env.JWT_EXPIRES_IN || '12h',
  },
  clockDriftToleranceSeconds: toInt(process.env.CLOCK_DRIFT_TOLERANCE_SECONDS, 300),
  paymentDeadlineDays: toInt(process.env.PAYMENT_DEADLINE_DAYS, 3),
  paymentExtendedDays: toInt(process.env.PAYMENT_EXTENDED_DAYS, 7),
};

module.exports = env;

const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

const healthRoutes = require('./routes/health');
const authRoutes = require('./routes/auth');
const referenceRoutes = require('./routes/references');
const syncRoutes = require('./routes/sync');
const citationRoutes = require('./routes/citations');
const hotspotRoutes = require('./routes/hotspots');
const reportRoutes = require('./routes/reports');
const adminRoutes = require('./routes/admin');
const { errorHandler } = require('./middleware/errorHandler');

function createApp() {
  const app = express();

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'https://*.tile.openstreetmap.org'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
    })
  );
  app.use(cors());
  app.use(express.json({ limit: '5mb' }));

  const nodeModulesDir = path.join(__dirname, '..', 'node_modules');
  const webPublicDir = path.join(__dirname, '..', '..', 'web', 'public');

  app.use('/vendor/bootstrap', express.static(path.join(nodeModulesDir, 'bootstrap', 'dist')));
  app.use('/vendor/leaflet', express.static(path.join(nodeModulesDir, 'leaflet', 'dist')));
  app.use('/vendor/chartjs', express.static(path.join(nodeModulesDir, 'chart.js', 'dist')));
  app.use(express.static(webPublicDir));

  app.use('/api', healthRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/references', referenceRoutes);
  app.use('/api/sync', syncRoutes);
  app.use('/api/citations', citationRoutes);
  app.use('/api/hotspots', hotspotRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/admin', adminRoutes);

  app.use((_req, res) => {
    res.status(404).json({ error: 'Endpoint not found' });
  });

  app.use(errorHandler);
  return app;
}

module.exports = { createApp };

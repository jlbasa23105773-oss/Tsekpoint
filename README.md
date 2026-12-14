# Tsekpoint — Space-Time Hotspot Analysis System

Municipality of San Fabian Vehicle Violation Management System with Space-Time Getis-Ord Gi* hotspot analysis for apprehension pattern detection.

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        TSEKPOINT STACK                           │
├─────────────────────────────────────────────────────────────────┤
│  Frontend (Nginx)          │  Backend API (Node/Express)        │
│  http://localhost:3000     │  http://localhost:3001             │
│  - Login / Dashboard       │  - Auth, Citations, Users          │
│  - Space-Time Hotspot Tab  │  - Proxies to Python service       │
│  - Time Animation Controls │                                    │
├─────────────────────────────────────────────────────────────────┤
│  Python Hotspot Service    │  MySQL Database                    │
│  http://localhost:8001     │  Port 3306                         │
│  - Space-Time Gi*          │  - Citations, Violations           │
│  - Spatial Gi*             │  - Space-Time Cube Views           │
│  - Trend Classification    │  - Audit Logs                      │
└─────────────────────────────────────────────────────────────────┘
```

## Quick Start (Docker)

```bash
# 1. Copy environment file
cp .env.example .env

# 2. Build and start all services
docker-compose up -d --build

# 3. Wait for database initialization (~30s), then access:
# Frontend:     http://localhost:3000
# Backend API:  http://localhost:3001
# Python API:   http://localhost:8001

# 4. Login with dev accounts:
# Police Admin:  admin1 / Tsekpoint@2026
# Treasurer:     treasurer1 / Tsekpoint@2026
```

## Manual Development Setup

### Prerequisites
- Node.js 20+
- Python 3.12+
- MySQL 8.0+
- GDAL/GEOS/PROJ (for geospatial libraries)

### Database
```bash
# Start MySQL (or use existing)
# Create database: tsekpoint_db
# Run schema files in order:
mysql -u root -p < backend/sql/001_schema.sql
mysql -u root -p < backend/sql/002_seed_violations.sql
mysql -u root -p < backend/sql/003_hotspot_indexes.sql
```

### Backend API
```bash
cd backend
npm install
# Copy .env.example to .env and configure DB credentials
npm run dev  # Runs on http://localhost:4000 (or PORT from .env)
```

### Python Hotspot Service
```bash
cd python-hotspot
# Create virtual environment
python -m venv venv
source venv/bin/activate  # Windows: venv\Scripts\activate
pip install -r requirements.txt
# Copy .env.example to .env and configure DB credentials
python main.py  # Runs on http://localhost:8001
```

### Frontend
```bash
cd web/public
# Serve with any static server, e.g.:
npx serve .
# Or use VS Code Live Server extension
```

## Space-Time Hotspot Analysis

### What It Does
Detects **where AND when** apprehensions cluster using Space-Time Getis-Ord Gi* statistic:
- **Spatial**: H3 hexagonal grid (resolution 8 ≈ 0.7 km²)
- **Temporal**: Hourly / Daily / Weekly bins
- **Statistical**: Z-scores, p-values with 999 permutations
- **Trends**: Hotspot / Coldspot / Not Significant

### Frontend Features
1. **Filter Panel**: Date range, violation type, barangay, time step
2. **Interactive Map**: Leaflet map with color-coded hexagons
3. **Time Animation**: Play/pause, slider, speed control
4. **Hour-of-Day Chart**: Bar chart of apprehensions by PST hour
5. **Barangay Ranking**: Table sorted by apprehension count
5. **Trend Summary**: Counts of hotspots/coldspots per time bin

### API Endpoints

#### Space-Time Gi* (Primary)
```
POST /hotspots/space-time
{
  "fromDate": "2024-01-01",
  "toDate": "2024-01-31",
  "violationId": 5,
  "barangay": "Poblacion",
  "timeStep": "1D",
  "spatialBin": "h3",
  "h3Resolution": 8,
  "spatialNeighbors": 8,
  "temporalLags": 1,
  "permutations": 999,
  "alpha": 0.05
}
```

Response:
```json
{
  "geojson": { "type": "FeatureCollection", "features": [...] },
  "summary": {
    "total_bins": 150,
    "hotspots": 12,
    "coldspots": 3,
    "not_significant": 135,
    "time_bins": 31,
    "spatial_units": 45
  },
  "metadata": { ... }
}
```

#### Spatial Gi* (Static)
```
POST /hotspots/spatial
```

#### Reference Data
```
GET /hotspots/violations    # Violation list for filter dropdown
GET /hotspots/barangays     # Barangays with apprehension counts
```

### Python Service Direct Endpoints
```
GET  /health                          # Health check
POST /api/hotspot/space-time          # Space-Time Gi*
POST /api/hotspot/spatial             # Spatial Gi*
GET  /api/hotspot/violations          # Violation reference
GET  /api/hotspot/barangays           # Barangay list
```

## Space-Time Cube Database Views

Created by `003_hotspot_indexes.sql`:
- `v_space_time_cube_h3_res8_daily`    - Daily H3 grid aggregation
- `v_space_time_cube_h3_res8_hourly`   - Hourly H3 grid aggregation
- `v_space_time_cube_h3_res8_weekly`   - Weekly H3 grid aggregation
- `v_barangay_temporal`                - Barangay × time breakdown
- `v_violation_spatial`                # Violation × location × time

Composite indexes for space-time queries:
- `idx_citations_spacetime` (lat, lng, apprehended_at_utc)
- `idx_citations_barangay_time` (barangay, apprehended_at_utc)
- `idx_citation_items_violation_citation`

## Configuration

### Time Steps
| Value | Description | Use Case |
|-------|-------------|----------|
| `1H`  | Hourly bins | Shift patterns, peak hours |
| `1D`  | Daily bins  | Daily patrol planning (default) |
| `1W`  | Weekly bins | Long-term trend analysis |

### H3 Resolution
| Resolution | Cell Area | Use Case |
|------------|-----------|----------|
| 7          | ~5.2 km²  | Municipal level |
| 8          | ~0.7 km²  | Barangay level (default) |
| 9          | ~0.1 km²  | Street-level |

### Statistical Parameters
- **Permutations**: 999 (default), 9999 (higher precision)
- **Alpha**: 0.05 (default), 0.01 (stricter)
- **Spatial Neighbors**: 8 (KNN)
- **Temporal Lags**: 1 (previous time bin)

## Production Deployment

1. **Update .env** with strong passwords and JWT secret
2. **Use Docker secrets** for sensitive values:
   ```yaml
   secrets:
     db_password:
       file: ./secrets/db_password.txt
   ```
3. **Configure reverse proxy** (Traefik/Nginx) with SSL
4. **Set resource limits** in docker-compose:
   ```yaml
   deploy:
     resources:
       limits:
         cpus: '2'
         memory: 2G
   ```
5. **Enable MySQL binary logging** for replication/backup
6. **Configure log aggregation** (ELK/Loki)

## Troubleshooting

### Python service fails to start
```bash
# Check GDAL/GEOS installation
docker-compose logs python-hotspot

# Rebuild with fresh cache
docker-compose build --no-cache python-hotspot
```

### Database connection refused
```bash
# Check DB health
docker-compose exec db mysqladmin ping -h localhost -u root -p

# Reset database volume
docker-compose down -v && docker-compose up -d
```

### Frontend shows "Failed to fetch"
- Check backend is running: `curl http://localhost:3001/health`
- Check Python service: `curl http://localhost:8001/health`
- Verify Nginx proxy config in `web/nginx.conf`

### Hotspot analysis returns no data
- Verify citations have latitude/longitude
- Check date range includes data
- Check violation filter matches data

## License
Municipality of San Fabian — Internal Use Only
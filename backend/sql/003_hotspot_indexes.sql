-- Space-Time Hotspot Analysis Indexes and Views
-- Run after 001_schema.sql

USE `tsekpoint_db`;

-- =============================================================================
-- COMPOSITE INDEXES FOR SPACE-TIME QUERIES
-- =============================================================================

-- Optimize spatial + temporal filtering for hotspot analysis
CREATE INDEX `idx_citations_spacetime` ON `citations` (`latitude`, `longitude`, `apprehended_at_utc`);

-- Optimize barangay + time queries
CREATE INDEX `idx_citations_barangay_time` ON `citations` (`barangay`, `apprehended_at_utc`);

-- Optimize violation-specific spatial queries
CREATE INDEX `idx_citation_items_violation_citation` ON `citation_items` (`violation_id`, `citation_id`);

-- =============================================================================
-- SPACE-TIME CUBE MATERIALIZED VIEW (MySQL 8.0+)
-- Pre-aggregates apprehensions into H3 hexagons × time bins
-- =============================================================================

-- H3 Resolution 8 cells covering San Fabian area (~0.7 km² each)
-- This view enables fast space-time Gi* queries

DROP VIEW IF EXISTS `v_space_time_cube_h3_res8_daily`;

CREATE VIEW `v_space_time_cube_h3_res8_daily` AS
WITH `geocoded` AS (
    SELECT
        c.`id`,
        c.`barangay`,
        c.`latitude`,
        c.`longitude`,
        c.`apprehended_at_utc`,
        c.`total_fine`,
        -- H3 cell at resolution 8 (approximate, using MySQL spatial functions)
        -- Note: For true H3, compute in application layer. This approximates with grid.
        FLOOR((c.`longitude` + 180) / 0.01) * 36000 + FLOOR((c.`latitude` + 90) / 0.01) AS `grid_cell_id`,
        DATE(c.`apprehended_at_utc`) AS `date_bin`
    FROM `citations` c
    WHERE c.`latitude` IS NOT NULL AND c.`longitude` IS NOT NULL
),
`aggregated` AS (
    SELECT
        `grid_cell_id`,
        `date_bin`,
        COUNT(*) AS `apprehension_count`,
        SUM(`total_fine`) AS `total_fines`,
        AVG(`latitude`) AS `center_lat`,
        AVG(`longitude`) AS `center_lng`,
        MAX(`barangay`) AS `dominant_barangay`  -- approximation
    FROM `geocoded`
    GROUP BY `grid_cell_id`, `date_bin`
)
SELECT
    `grid_cell_id`,
    `date_bin`,
    `apprehension_count`,
    `total_fines`,
    `center_lat`,
    `center_lng`,
    `dominant_barangay`,
    -- Add spatial reference for mapping
    ST_PointFromText(CONCAT('POINT(', `center_lng`, ' ', `center_lat`, ')'), 4326) AS `geometry`
FROM `aggregated`;

-- =============================================================================
-- HOURLY SPACE-TIME CUBE VIEW (for finer temporal analysis)
-- =============================================================================

DROP VIEW IF EXISTS `v_space_time_cube_h3_res8_hourly`;

CREATE VIEW `v_space_time_cube_h3_res8_hourly` AS
WITH `geocoded` AS (
    SELECT
        c.`id`,
        c.`barangay`,
        c.`latitude`,
        c.`longitude`,
        c.`apprehended_at_utc`,
        c.`total_fine`,
        FLOOR((c.`longitude` + 180) / 0.01) * 36000 + FLOOR((c.`latitude` + 90) / 0.01) AS `grid_cell_id`,
        DATE_FORMAT(c.`apprehended_at_utc`, '%Y-%m-%d %H:00:00') AS `hour_bin`
    FROM `citations` c
    WHERE c.`latitude` IS NOT NULL AND c.`longitude` IS NOT NULL
),
`aggregated` AS (
    SELECT
        `grid_cell_id`,
        `hour_bin`,
        COUNT(*) AS `apprehension_count`,
        SUM(`total_fine`) AS `total_fines`,
        AVG(`latitude`) AS `center_lat`,
        AVG(`longitude`) AS `center_lng`,
        MAX(`barangay`) AS `dominant_barangay`
    FROM `geocoded`
    GROUP BY `grid_cell_id`, `hour_bin`
)
SELECT
    `grid_cell_id`,
    `hour_bin`,
    `apprehension_count`,
    `total_fines`,
    `center_lat`,
    `center_lng`,
    `dominant_barangay`,
    ST_PointFromText(CONCAT('POINT(', `center_lng`, ' ', `center_lat`, ')'), 4326) AS `geometry`
FROM `aggregated`;

-- =============================================================================
-- WEEKLY SPACE-TIME CUBE VIEW (for trend analysis)
-- =============================================================================

DROP VIEW IF EXISTS `v_space_time_cube_h3_res8_weekly`;

CREATE VIEW `v_space_time_cube_h3_res8_weekly` AS
WITH `geocoded` AS (
    SELECT
        c.`id`,
        c.`barangay`,
        c.`latitude`,
        c.`longitude`,
        c.`apprehended_at_utc`,
        c.`total_fine`,
        FLOOR((c.`longitude` + 180) / 0.01) * 36000 + FLOOR((c.`latitude` + 90) / 0.01) AS `grid_cell_id`,
        DATE_SUB(DATE(c.`apprehended_at_utc`), INTERVAL WEEKDAY(c.`apprehended_at_utc`) DAY) AS `week_start`
    FROM `citations` c
    WHERE c.`latitude` IS NOT NULL AND c.`longitude` IS NOT NULL
),
`aggregated` AS (
    SELECT
        `grid_cell_id`,
        `week_start`,
        COUNT(*) AS `apprehension_count`,
        SUM(`total_fine`) AS `total_fines`,
        AVG(`latitude`) AS `center_lat`,
        AVG(`longitude`) AS `center_lng`,
        MAX(`barangay`) AS `dominant_barangay`
    FROM `geocoded`
    GROUP BY `grid_cell_id`, `week_start`
)
SELECT
    `grid_cell_id`,
    `week_start` AS `week_bin`,
    `apprehension_count`,
    `total_fines`,
    `center_lat`,
    `center_lng`,
    `dominant_barangay`,
    ST_PointFromText(CONCAT('POINT(', `center_lng`, ' ', `center_lat`, ')'), 4326) AS `geometry`
FROM `aggregated`;

-- =============================================================================
-- BARANGAY-LEVEL TEMPORAL AGGREGATION VIEW
-- For quick barangay trend charts without spatial binning
-- =============================================================================

DROP VIEW IF EXISTS `v_barangay_temporal`;

CREATE VIEW `v_barangay_temporal` AS
SELECT
    c.`barangay`,
    DATE(CONVERT_TZ(c.`apprehended_at_utc`, '+00:00', '+08:00')) AS `date_pst`,
    HOUR(CONVERT_TZ(c.`apprehended_at_utc`, '+00:00', '+08:00')) AS `hour_pst`,
    DAYNAME(CONVERT_TZ(c.`apprehended_at_utc`, '+00:00', '+08:00')) AS `day_name`,
    DAYOFWEEK(CONVERT_TZ(c.`apprehended_at_utc`, '+00:00', '+08:00')) AS `day_num`,
    WEEK(CONVERT_TZ(c.`apprehended_at_utc`, '+00:00', '+08:00'), 3) AS `week_num`,
    COUNT(*) AS `apprehension_count`,
    SUM(c.`total_fine`) AS `total_fines`,
    AVG(c.`latitude`) AS `avg_lat`,
    AVG(c.`longitude`) AS `avg_lng`
FROM `citations` c
WHERE c.`latitude` IS NOT NULL AND c.`longitude` IS NOT NULL
GROUP BY
    c.`barangay`,
    DATE(CONVERT_TZ(c.`apprehended_at_utc`, '+00:00', '+08:00')),
    HOUR(CONVERT_TZ(c.`apprehended_at_utc`, '+00:00', '+08:00')),
    DAYNAME(CONVERT_TZ(c.`apprehended_at_utc`, '+00:00', '+08:00')),
    DAYOFWEEK(CONVERT_TZ(c.`apprehended_at_utc`, '+00:00', '+08:00')),
    WEEK(CONVERT_TZ(c.`apprehended_at_utc`, '+00:00', '+08:00'), 3);

-- =============================================================================
-- VIOLATION-SPECIFIC SPATIAL VIEW
-- =============================================================================

DROP VIEW IF EXISTS `v_violation_spatial`;

CREATE VIEW `v_violation_spatial` AS
SELECT
    ci.`violation_id`,
    vr.`code` AS `violation_code`,
    vr.`violation_name`,
    c.`id` AS `citation_id`,
    c.`barangay`,
    c.`latitude`,
    c.`longitude`,
    c.`apprehended_at_utc`,
    c.`total_fine`,
    DATE(CONVERT_TZ(c.`apprehended_at_utc`, '+00:00', '+08:00')) AS `date_pst`,
    HOUR(CONVERT_TZ(c.`apprehended_at_utc`, '+00:00', '+08:00')) AS `hour_pst`
FROM `citation_items` ci
JOIN `citations` c ON c.`id` = ci.`citation_id`
JOIN `violations_ref` vr ON vr.`id` = ci.`violation_id`
WHERE c.`latitude` IS NOT NULL AND c.`longitude` IS NOT NULL
  AND vr.`is_active` = 1;

-- =============================================================================
-- GRANT PERMISSIONS (adjust user as needed)
-- =============================================================================

-- GRANT SELECT ON `tsekpoint_db`.`v_space_time_cube_h3_res8_daily` TO 'tsekpoint_user'@'%';
-- GRANT SELECT ON `tsekpoint_db`.`v_space_time_cube_h3_res8_hourly` TO 'tsekpoint_user'@'%';
-- GRANT SELECT ON `tsekpoint_db`.`v_space_time_cube_h3_res8_weekly` TO 'tsekpoint_user'@'%';
-- GRANT SELECT ON `tsekpoint_db`.`v_barangay_temporal` TO 'tsekpoint_user'@'%';
-- GRANT SELECT ON `tsekpoint_db`.`v_violation_spatial` TO 'tsekpoint_user'@'%';

-- =============================================================================
-- USAGE NOTES
-- =============================================================================
/*
-- Daily space-time cube query:
SELECT * FROM v_space_time_cube_h3_res8_daily
WHERE date_bin BETWEEN '2024-01-01' AND '2024-01-31'
  AND center_lat BETWEEN 16.0 AND 16.2
  AND center_lng BETWEEN 120.3 AND 120.5;

-- Hourly space-time cube for specific violation:
SELECT stc.* FROM v_space_time_cube_h3_res8_hourly stc
JOIN v_violation_spatial vs ON vs.grid_cell_id = stc.grid_cell_id
   AND vs.date_pst = stc.hour_bin
WHERE vs.violation_id = 5
  AND stc.hour_bin BETWEEN '2024-01-15 00:00:00' AND '2024-01-15 23:00:00';

-- Barangay trend over time:
SELECT barangay, date_pst, SUM(apprehension_count) as daily_count
FROM v_barangay_temporal
WHERE date_pst BETWEEN '2024-01-01' AND '2024-01-31'
GROUP BY barangay, date_pst
ORDER BY barangay, date_pst;

-- Hour-of-day pattern by barangay:
SELECT barangay, hour_pst, SUM(apprehension_count) as hourly_count
FROM v_barangay_temporal
WHERE date_pst BETWEEN '2024-01-01' AND '2024-01-31'
GROUP BY barangay, hour_pst
ORDER BY barangay, hour_pst;
*/
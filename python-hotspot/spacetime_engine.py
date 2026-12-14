"""
Core Space-Time Hotspot Analysis Engine (pure in-memory computation).
Implements:
- PST (+08:00) temporal binning (1H, 1D, 1W)
- H3 hexagonal or fishnet spatial binning with GeoJSON Polygon geometries
- Barangay centroid fallback so no apprehension record is dropped
- Spatial Getis-Ord Gi* and Space-Time Getis-Ord Gi* with permutation p-values
- Emerging Hotspot Trend classification across time bins
- Record-level traceability (citation IDs, tickets, coordinates)
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
import math
import numpy as np
import pandas as pd
import h3

from barangays import resolve_coordinates

PST_TZ = timezone(timedelta(hours=8))


def _parse_pst_timestamp(row: Dict[str, Any]) -> datetime:
    """Parse apprehended_at_pst or convert apprehended_at_utc into timezone-aware PST (+08:00)."""
    pst_raw = row.get("apprehended_at_pst")
    if pst_raw:
        try:
            dt = datetime.fromisoformat(str(pst_raw).replace("Z", "+00:00"))
            if dt.tzinfo is None:
                return dt.replace(tzinfo=PST_TZ)
            return dt.astimezone(PST_TZ)
        except ValueError:
            pass

    utc_raw = row.get("apprehended_at_utc")
    if isinstance(utc_raw, datetime):
        dt = utc_raw if utc_raw.tzinfo else utc_raw.replace(tzinfo=timezone.utc)
        return dt.astimezone(PST_TZ)
    if utc_raw:
        dt = datetime.fromisoformat(str(utc_raw).replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(PST_TZ)

    return datetime.now(PST_TZ)


def _floor_pst_bin(dt: datetime, time_step: str) -> Tuple[pd.Timestamp, str]:
    """Floor a PST datetime to 1H, 1D, or 1W (Monday start) and return (sortable_ts, label)."""
    local = dt.astimezone(PST_TZ).replace(tzinfo=None)
    if time_step == "1H":
        floored = local.replace(minute=0, second=0, microsecond=0)
        return pd.Timestamp(floored), floored.strftime("%Y-%m-%d %H:00 PST")
    if time_step == "1W":
        monday = (local - timedelta(days=local.weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
        return pd.Timestamp(monday), f"Week of {monday.strftime('%Y-%m-%d')}"
    # Default 1D
    day = local.replace(hour=0, minute=0, second=0, microsecond=0)
    return pd.Timestamp(day), day.strftime("%Y-%m-%d")


def _generate_bin_range(min_ts: pd.Timestamp, max_ts: pd.Timestamp, time_step: str) -> List[Tuple[pd.Timestamp, str]]:
    """Generate a contiguous list of time bins from min_ts to max_ts (capped at 500 bins)."""
    bins: List[Tuple[pd.Timestamp, str]] = []
    if time_step == "1H":
        delta = timedelta(hours=1)
        fmt = lambda t: t.strftime("%Y-%m-%d %H:00 PST")
    elif time_step == "1W":
        delta = timedelta(weeks=1)
        fmt = lambda t: f"Week of {t.strftime('%Y-%m-%d')}"
    else:
        delta = timedelta(days=1)
        fmt = lambda t: t.strftime("%Y-%m-%d")

    cur = min_ts.to_pydatetime()
    end = max_ts.to_pydatetime()
    while cur <= end and len(bins) < 500:
        bins.append((pd.Timestamp(cur), fmt(cur)))
        cur += delta
    return bins


def _h3_polygon_coords(cell_id: str) -> List[List[List[float]]]:
    """Return GeoJSON Polygon coordinates [[[lng, lat], ...]] for an H3 cell."""
    boundary = h3.cell_to_boundary(cell_id)  # list of (lat, lng)
    ring = [[float(lng), float(lat)] for lat, lng in boundary]
    if ring and ring[0] != ring[-1]:
        ring.append(ring[0])
    return [ring]


def _fishnet_polygon_coords(cell_id: str, step: float = 0.008) -> Tuple[List[List[List[float]]], float, float]:
    """Return GeoJSON Polygon coordinates and centroid for a fishnet grid cell."""
    gx_str, gy_str = cell_id.split("_")
    gx, gy = int(gx_str), int(gy_str)
    min_lng = gx * step
    max_lng = (gx + 1) * step
    min_lat = gy * step
    max_lat = (gy + 1) * step
    ring = [
        [min_lng, min_lat],
        [max_lng, min_lat],
        [max_lng, max_lat],
        [min_lng, max_lat],
        [min_lng, min_lat],
    ]
    return [ring], (min_lat + max_lat) / 2.0, (min_lng + max_lng) / 2.0


def _assign_spatial_cell(lat: float, lng: float, spatial_bin: str, h3_resolution: int) -> Tuple[str, Dict[str, Any], float, float]:
    """Assign a coordinate to either an H3 hexagon or fishnet cell with Polygon geometry."""
    if spatial_bin == "fishnet":
        step = 0.008
        gx = math.floor(lng / step)
        gy = math.floor(lat / step)
        cell_id = f"{gx}_{gy}"
        coords, c_lat, c_lng = _fishnet_polygon_coords(cell_id, step)
        return cell_id, {"type": "Polygon", "coordinates": coords}, c_lat, c_lng

    cell_id = h3.latlng_to_cell(lat, lng, h3_resolution)
    c_lat, c_lng = h3.cell_to_latlng(cell_id)
    coords = _h3_polygon_coords(cell_id)
    return cell_id, {"type": "Polygon", "coordinates": coords}, float(c_lat), float(c_lng)


def _knn_adjacency(coords: np.ndarray, k: int) -> np.ndarray:
    """
    Build binary spatial weight matrix W_s (S x S) including self-neighbor (w_ii = 1)
    as required by Getis-Ord Gi*.
    """
    n = len(coords)
    if n == 0:
        return np.zeros((0, 0), dtype=float)
    if n == 1:
        return np.ones((1, 1), dtype=float)

    eff_k = max(1, min(k, n - 1))
    # Euclidean distance in degrees (sufficient for local municipal scale ~10 km)
    diff = coords[:, None, :] - coords[None, :, :]
    dist = np.sqrt(np.sum(diff * diff, axis=2))
    w = np.zeros((n, n), dtype=float)
    for i in range(n):
        order = np.argsort(dist[i])
        # Include self (order[0] == i) plus nearest eff_k neighbors
        w[i, i] = 1.0
        added = 0
        for j in order:
            if j == i:
                continue
            w[i, j] = 1.0
            added += 1
            if added >= eff_k:
                break
    return w


def _compute_gi_star_with_permutations(
    values: np.ndarray,
    w_matrix: np.ndarray,
    permutations: int = 999,
    seed: int = 42,
) -> Tuple[np.ndarray, np.ndarray]:
    """
    Compute Getis-Ord Gi* Z-scores and two-sided Monte Carlo permutation p-values.
    values: 1D array of length N
    w_matrix: N x N binary/non-negative weight matrix (with self-weights w_ii > 0)
    """
    n = len(values)
    if n < 3 or float(np.std(values)) == 0.0:
        return np.zeros(n, dtype=float), np.ones(n, dtype=float)

    x_bar = float(np.mean(values))
    s_std = float(np.std(values, ddof=0))
    if s_std == 0.0:
        return np.zeros(n, dtype=float), np.ones(n, dtype=float)

    sum_w = np.sum(w_matrix, axis=1)
    sum_w2 = np.sum(w_matrix * w_matrix, axis=1)
    denom_inner = np.maximum((n * sum_w2 - sum_w * sum_w) / max(n - 1, 1), 1e-12)
    denom = s_std * np.sqrt(denom_inner)

    wx = w_matrix @ values
    z_obs = (wx - x_bar * sum_w) / denom

    # Vectorized Monte Carlo permutation test
    rng = np.random.default_rng(seed)
    n_perm = max(99, min(int(permutations), 9999))
    abs_obs = np.abs(z_obs)
    extreme_counts = np.zeros(n, dtype=int)

    # Batch permutations to keep memory bounded
    batch_size = min(200, n_perm)
    done = 0
    while done < n_perm:
        cur_b = min(batch_size, n_perm - done)
        perm_vals = np.array([rng.permutation(values) for _ in range(cur_b)])  # (B, N)
        perm_wx = perm_vals @ w_matrix.T  # (B, N)
        perm_z = (perm_wx - x_bar * sum_w[None, :]) / denom[None, :]
        extreme_counts += np.sum(np.abs(perm_z) >= abs_obs[None, :], axis=0)
        done += cur_b

    p_vals = (extreme_counts + 1.0) / (n_perm + 1.0)
    return z_obs, p_vals


def _classify_bin(z_score: float, p_value: float, alpha: float) -> str:
    if p_value >= alpha:
        return "Not Significant"
    if z_score > 1.645:
        return "Hotspot"
    if z_score < -1.645:
        return "Coldspot"
    return "Not Significant"


def _classify_emerging_trend(z_series: List[float], p_series: List[float], alpha: float) -> str:
    """
    Classify a spatial unit's space-time trajectory across time bins:
    Persistent, Intensifying, Consecutive, New, Diminishing, Sporadic, or No Pattern Detected.
    """
    n = len(z_series)
    if n == 0:
        return "No Pattern Detected"

    hot_flags = [p < alpha and z > 1.645 for z, p in zip(z_series, p_series)]
    cold_flags = [p < alpha and z < -1.645 for z, p in zip(z_series, p_series)]

    hot_count = sum(hot_flags)
    cold_count = sum(cold_flags)

    if hot_count == 0 and cold_count == 0:
        return "No Pattern Detected"

    # Compute simple rank correlation (time vs z_score) for trend direction
    if n >= 3 and float(np.std(z_series)) > 0:
        t_idx = np.arange(n, dtype=float)
        corr = float(np.corrcoef(t_idx, np.array(z_series, dtype=float))[0, 1])
        if math.isnan(corr):
            corr = 0.0
    else:
        corr = 0.0

    if hot_count >= cold_count:
        ratio = hot_count / n
        last_hot = hot_flags[-1]
        prev_hot = hot_flags[-2] if n >= 2 else False

        if hot_count == 1 and last_hot and n >= 2:
            return "New Hotspot"
        if ratio >= 0.8 and last_hot:
            return "Intensifying Hotspot" if corr > 0.3 else "Persistent Hotspot"
        if last_hot and prev_hot:
            return "Intensifying Hotspot" if corr > 0.35 else "Consecutive Hotspot"
        if not last_hot and any(hot_flags[:-1]) and corr < -0.25:
            return "Diminishing Hotspot"
        return "Sporadic Hotspot"

    ratio = cold_count / n
    last_cold = cold_flags[-1]
    if ratio >= 0.8 and last_cold:
        return "Persistent Coldspot"
    if last_cold and (cold_flags[-2] if n >= 2 else False):
        return "Consecutive Coldspot"
    return "Sporadic Coldspot"


def prepare_records(rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Normalize DB rows with PST timestamps and guaranteed coordinates (GPS or barangay fallback)."""
    prepared: List[Dict[str, Any]] = []
    for r in rows:
        lat, lng, is_approx = resolve_coordinates(
            r.get("latitude"), r.get("longitude"), r.get("barangay")
        )
        pst_dt = _parse_pst_timestamp(r)
        prepared.append({
            "id": int(r["id"]),
            "ticket_number": r.get("ticket_number") or "",
            "barangay": r.get("barangay") or "Unknown",
            "place_details": r.get("place_details") or "",
            "latitude": lat,
            "longitude": lng,
            "approximate_location": is_approx,
            "pst_dt": pst_dt,
            "apprehended_at_pst": r.get("apprehended_at_pst") or pst_dt.isoformat(),
            "total_fine": float(r.get("total_fine") or 0.0),
            "violations": r.get("violations") or "",
            "violator_name": r.get("violator_name") or "",
        })
    return prepared


def analyze_space_time(
    rows: List[Dict[str, Any]],
    time_step: str = "1D",
    spatial_bin: str = "h3",
    h3_resolution: int = 8,
    spatial_neighbors: int = 8,
    temporal_lags: int = 1,
    permutations: int = 999,
    alpha: float = 0.05,
) -> Dict[str, Any]:
    """Run Space-Time Getis-Ord Gi* analysis with full record traceability."""
    records = prepare_records(rows)
    if not records:
        return {
            "geojson": {"type": "FeatureCollection", "features": []},
            "emerging_trends": {"type": "FeatureCollection", "features": []},
            "timeline": [],
            "points": [],
            "summary": {
                "total_bins": 0,
                "hotspots": 0,
                "coldspots": 0,
                "not_significant": 0,
                "time_bins": 0,
                "spatial_units": 0,
                "total_records": 0,
                "approximate_records": 0,
                "analysis_type": "Space-Time Getis-Ord Gi*",
                "time_step": time_step,
                "spatial_bin": spatial_bin,
                "h3_resolution": h3_resolution,
            },
            "metadata": {
                "crs": "EPSG:4326",
                "timezone": "Asia/Manila (+08:00)",
                "message": "No apprehensions found for given filters",
            },
        }

    # Assign spatial cell & PST time bin to every record
    cell_meta: Dict[str, Dict[str, Any]] = {}
    for rec in records:
        cell_id, geom, c_lat, c_lng = _assign_spatial_cell(
            rec["latitude"], rec["longitude"], spatial_bin, h3_resolution
        )
        t_ts, t_label = _floor_pst_bin(rec["pst_dt"], time_step)
        rec["spatial_id"] = cell_id
        rec["time_ts"] = t_ts
        rec["time_label"] = t_label
        if cell_id not in cell_meta:
            cell_meta[cell_id] = {
                "geometry": geom,
                "center_lat": c_lat,
                "center_lng": c_lng,
            }

    min_ts = min(r["time_ts"] for r in records)
    max_ts = max(r["time_ts"] for r in records)
    time_bins = _generate_bin_range(min_ts, max_ts, time_step)
    time_ts_list = [tb[0] for tb in time_bins]
    time_label_map = {tb[0]: tb[1] for tb in time_bins}

    spatial_ids = sorted(cell_meta.keys())
    s_count = len(spatial_ids)
    t_count = len(time_ts_list)
    s_index = {sid: idx for idx, sid in enumerate(spatial_ids)}
    t_index = {ts: idx for idx, ts in enumerate(time_ts_list)}

    # Build S x T count matrix and cell-bin record index
    counts = np.zeros((s_count, t_count), dtype=float)
    fines = np.zeros((s_count, t_count), dtype=float)
    cell_bin_records: Dict[Tuple[int, int], List[Dict[str, Any]]] = {}

    for rec in records:
        si = s_index[rec["spatial_id"]]
        ti = t_index.get(rec["time_ts"])
        if ti is None:
            continue
        counts[si, ti] += 1.0
        fines[si, ti] += rec["total_fine"]
        cell_bin_records.setdefault((si, ti), []).append(rec)

    # Spatial weight matrix W_s (S x S) and causal temporal lag matrix W_t (T x T)
    coord_arr = np.array(
        [[cell_meta[sid]["center_lng"], cell_meta[sid]["center_lat"]] for sid in spatial_ids],
        dtype=float,
    )
    w_spatial = _knn_adjacency(coord_arr, spatial_neighbors)

    w_temporal = np.eye(t_count, dtype=float)
    for lag in range(1, max(1, temporal_lags) + 1):
        # Include previous `lag` bins (causal space-time cube neighborhood)
        w_temporal += np.eye(t_count, k=-lag, dtype=float)

    # Space-time weight matrix via Kronecker product: (S*T) x (S*T)
    total_st = s_count * t_count
    if total_st <= 4000 and total_st >= 3:
        w_st = np.kron(w_spatial, w_temporal)
        flat_vals = counts.reshape(-1)
        z_flat, p_flat = _compute_gi_star_with_permutations(
            flat_vals, w_st, permutations=permutations
        )
        z_mat = z_flat.reshape(s_count, t_count)
        p_mat = p_flat.reshape(s_count, t_count)
    else:
        # Fallback if huge cube (>4000 cells*bins) or <3 bins: run per-bin spatial Gi*
        z_mat = np.zeros((s_count, t_count), dtype=float)
        p_mat = np.ones((s_count, t_count), dtype=float)
        for ti in range(t_count):
            z_col, p_col = _compute_gi_star_with_permutations(
                counts[:, ti], w_spatial, permutations=permutations
            )
            z_mat[:, ti] = z_col
            p_mat[:, ti] = p_col

    # Classify overall emerging trend per spatial unit
    emerging_features: List[Dict[str, Any]] = []
    cell_overall_trend: Dict[int, str] = {}

    for si, sid in enumerate(spatial_ids):
        z_series = [float(z_mat[si, ti]) for ti in range(t_count)]
        p_series = [float(p_mat[si, ti]) for ti in range(t_count)]
        trend_label = _classify_emerging_trend(z_series, p_series, alpha)
        cell_overall_trend[si] = trend_label

        cell_recs = [r for ti in range(t_count) for r in cell_bin_records.get((si, ti), [])]
        dom_barangay = (
            pd.Series([r["barangay"] for r in cell_recs]).mode().iloc[0]
            if cell_recs
            else "Unknown"
        )
        hot_bins = sum(1 for z, p in zip(z_series, p_series) if p < alpha and z > 1.645)
        cold_bins = sum(1 for z, p in zip(z_series, p_series) if p < alpha and z < -1.645)

        emerging_features.append({
            "type": "Feature",
            "geometry": cell_meta[sid]["geometry"],
            "properties": {
                "spatial_id": sid,
                "center_lat": cell_meta[sid]["center_lat"],
                "center_lng": cell_meta[sid]["center_lng"],
                "barangay": dom_barangay,
                "overall_trend": trend_label,
                "total_count": int(sum(counts[si, :])),
                "total_fine": float(sum(fines[si, :])),
                "hot_bins": hot_bins,
                "cold_bins": cold_bins,
                "latest_z_score": float(z_series[-1]) if z_series else 0.0,
                "latest_p_value": float(p_series[-1]) if p_series else 1.0,
                "approximate_records": sum(1 for r in cell_recs if r["approximate_location"]),
                "citation_ids": [r["id"] for r in cell_recs],
            },
        })

    # Build space-time bin GeoJSON features (include all bins with count > 0 so map shows active clusters)
    features: List[Dict[str, Any]] = []
    timeline: List[Dict[str, Any]] = []
    hotspots_total = 0
    coldspots_total = 0
    ns_total = 0

    for ti, ts in enumerate(time_ts_list):
        t_label = time_label_map[ts]
        bin_hot = 0
        bin_cold = 0
        bin_ns = 0
        bin_count = int(sum(counts[:, ti]))

        for si, sid in enumerate(spatial_ids):
            recs = cell_bin_records.get((si, ti), [])
            if not recs:
                continue

            z_val = float(z_mat[si, ti])
            p_val = float(p_mat[si, ti])
            cluster_type = _classify_bin(z_val, p_val, alpha)

            if cluster_type == "Hotspot":
                hotspots_total += 1
                bin_hot += 1
            elif cluster_type == "Coldspot":
                coldspots_total += 1
                bin_cold += 1
            else:
                ns_total += 1
                bin_ns += 1

            dom_barangay = pd.Series([r["barangay"] for r in recs]).mode().iloc[0]
            approx_n = sum(1 for r in recs if r["approximate_location"])

            features.append({
                "type": "Feature",
                "geometry": cell_meta[sid]["geometry"],
                "properties": {
                    "spatial_id": sid,
                    "center_lat": cell_meta[sid]["center_lat"],
                    "center_lng": cell_meta[sid]["center_lng"],
                    "time_bin": t_label,
                    "time_iso": ts.strftime("%Y-%m-%dT%H:%M:%S+08:00"),
                    "count": len(recs),
                    "total_fine": float(fines[si, ti]),
                    "barangay": dom_barangay,
                    "approximate_records": approx_n,
                    "z_score": round(z_val, 4),
                    "p_value": round(p_val, 4),
                    "cluster_type": cluster_type,
                    "trend": cluster_type,
                    "overall_trend": cell_overall_trend[si],
                    "citation_ids": [r["id"] for r in recs],
                    "tickets": [
                        {
                            "id": r["id"],
                            "ticket_number": r["ticket_number"],
                            "violator_name": r["violator_name"],
                            "barangay": r["barangay"],
                            "place_details": r["place_details"],
                            "apprehended_at_pst": r["apprehended_at_pst"],
                            "violations": r["violations"],
                            "total_fine": r["total_fine"],
                            "approximate_location": r["approximate_location"],
                            "latitude": r["latitude"],
                            "longitude": r["longitude"],
                        }
                        for r in recs[:50]
                    ],
                },
            })

        timeline.append({
            "time_bin": t_label,
            "time_iso": ts.strftime("%Y-%m-%dT%H:%M:%S+08:00"),
            "total_count": bin_count,
            "hotspots": bin_hot,
            "coldspots": bin_cold,
            "not_significant": bin_ns,
        })

    points = [
        {
            "id": r["id"],
            "ticket_number": r["ticket_number"],
            "violator_name": r["violator_name"],
            "barangay": r["barangay"],
            "place_details": r["place_details"],
            "latitude": r["latitude"],
            "longitude": r["longitude"],
            "approximate_location": r["approximate_location"],
            "apprehended_at_pst": r["apprehended_at_pst"],
            "time_bin": r["time_label"],
            "violations": r["violations"],
            "total_fine": r["total_fine"],
            "spatial_id": r["spatial_id"],
        }
        for r in records[:1000]
    ]

    approx_total = sum(1 for r in records if r["approximate_location"])

    return {
        "geojson": {"type": "FeatureCollection", "features": features},
        "emerging_trends": {"type": "FeatureCollection", "features": emerging_features},
        "timeline": timeline,
        "points": points,
        "summary": {
            "total_bins": len(features),
            "hotspots": hotspots_total,
            "coldspots": coldspots_total,
            "not_significant": ns_total,
            "time_bins": t_count,
            "spatial_units": s_count,
            "total_records": len(records),
            "approximate_records": approx_total,
            "analysis_type": "Space-Time Getis-Ord Gi*",
            "time_step": time_step,
            "spatial_bin": spatial_bin,
            "h3_resolution": h3_resolution,
        },
        "metadata": {
            "crs": "EPSG:4326",
            "timezone": "Asia/Manila (+08:00)",
            "generated_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "trend_types": ["Hotspot", "Coldspot", "Not Significant"],
        },
    }


def analyze_spatial(
    rows: List[Dict[str, Any]],
    spatial_bin: str = "h3",
    h3_resolution: int = 8,
    spatial_neighbors: int = 8,
    permutations: int = 999,
    alpha: float = 0.05,
) -> Dict[str, Any]:
    """Run static Spatial Getis-Ord Gi* aggregated across the full date range."""
    records = prepare_records(rows)
    if not records:
        return {
            "geojson": {"type": "FeatureCollection", "features": []},
            "points": [],
            "summary": {
                "total_points": 0,
                "spatial_units": 0,
                "hotspots": 0,
                "coldspots": 0,
                "not_significant": 0,
                "total_records": 0,
                "approximate_records": 0,
                "analysis_type": "Spatial Getis-Ord Gi*",
            },
            "metadata": {
                "crs": "EPSG:4326",
                "timezone": "Asia/Manila (+08:00)",
                "message": "No apprehensions found for given filters",
            },
        }

    cell_meta: Dict[str, Dict[str, Any]] = {}
    cell_records: Dict[str, List[Dict[str, Any]]] = {}

    for rec in records:
        cell_id, geom, c_lat, c_lng = _assign_spatial_cell(
            rec["latitude"], rec["longitude"], spatial_bin, h3_resolution
        )
        rec["spatial_id"] = cell_id
        if cell_id not in cell_meta:
            cell_meta[cell_id] = {
                "geometry": geom,
                "center_lat": c_lat,
                "center_lng": c_lng,
            }
        cell_records.setdefault(cell_id, []).append(rec)

    spatial_ids = sorted(cell_meta.keys())
    counts = np.array([len(cell_records[sid]) for sid in spatial_ids], dtype=float)
    coord_arr = np.array(
        [[cell_meta[sid]["center_lng"], cell_meta[sid]["center_lat"]] for sid in spatial_ids],
        dtype=float,
    )
    w_spatial = _knn_adjacency(coord_arr, spatial_neighbors)
    z_scores, p_vals = _compute_gi_star_with_permutations(
        counts, w_spatial, permutations=permutations
    )

    features: List[Dict[str, Any]] = []
    hotspots = 0
    coldspots = 0
    ns = 0

    for idx, sid in enumerate(spatial_ids):
        recs = cell_records[sid]
        z_val = float(z_scores[idx])
        p_val = float(p_vals[idx])
        cluster_type = _classify_bin(z_val, p_val, alpha)

        if cluster_type == "Hotspot":
            hotspots += 1
        elif cluster_type == "Coldspot":
            coldspots += 1
        else:
            ns += 1

        dom_barangay = pd.Series([r["barangay"] for r in recs]).mode().iloc[0]
        approx_n = sum(1 for r in recs if r["approximate_location"])

        features.append({
            "type": "Feature",
            "geometry": cell_meta[sid]["geometry"],
            "properties": {
                "spatial_id": sid,
                "center_lat": cell_meta[sid]["center_lat"],
                "center_lng": cell_meta[sid]["center_lng"],
                "count": len(recs),
                "total_fine": float(sum(r["total_fine"] for r in recs)),
                "barangay": dom_barangay,
                "approximate_records": approx_n,
                "z_score": round(z_val, 4),
                "p_value": round(p_val, 4),
                "cluster_type": cluster_type,
                "citation_ids": [r["id"] for r in recs],
                "tickets": [
                    {
                        "id": r["id"],
                        "ticket_number": r["ticket_number"],
                        "violator_name": r["violator_name"],
                        "barangay": r["barangay"],
                        "place_details": r["place_details"],
                        "apprehended_at_pst": r["apprehended_at_pst"],
                        "violations": r["violations"],
                        "total_fine": r["total_fine"],
                        "approximate_location": r["approximate_location"],
                        "latitude": r["latitude"],
                        "longitude": r["longitude"],
                    }
                    for r in recs[:50]
                ],
            },
        })

    points = [
        {
            "id": r["id"],
            "ticket_number": r["ticket_number"],
            "violator_name": r["violator_name"],
            "barangay": r["barangay"],
            "place_details": r["place_details"],
            "latitude": r["latitude"],
            "longitude": r["longitude"],
            "approximate_location": r["approximate_location"],
            "apprehended_at_pst": r["apprehended_at_pst"],
            "violations": r["violations"],
            "total_fine": r["total_fine"],
            "spatial_id": r["spatial_id"],
        }
        for r in records[:1000]
    ]

    return {
        "geojson": {"type": "FeatureCollection", "features": features},
        "points": points,
        "summary": {
            "total_points": len(records),
            "spatial_units": len(spatial_ids),
            "hotspots": hotspots,
            "coldspots": coldspots,
            "not_significant": ns,
            "total_records": len(records),
            "approximate_records": sum(1 for r in records if r["approximate_location"]),
            "analysis_type": "Spatial Getis-Ord Gi*",
            "spatial_bin": spatial_bin,
            "h3_resolution": h3_resolution,
        },
        "metadata": {
            "crs": "EPSG:4326",
            "timezone": "Asia/Manila (+08:00)",
            "generated_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        },
    }

"""
Unit & API tests for the Tsekpoint Space-Time Hotspot Analysis Engine.
Run with: python -m unittest discover -s python-hotspot -p "test_*.py"
"""
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from barangays import SAN_FABIAN_CENTER, resolve_coordinates
from spacetime_engine import (
    _classify_emerging_trend,
    analyze_space_time,
    analyze_spatial,
)
import main as hotspot_main


class TestBarangayFallback(unittest.TestCase):
    def test_uses_exact_gps_when_valid(self):
        lat, lng, approx = resolve_coordinates(16.125, 120.405, "Poblacion")
        self.assertAlmostEqual(lat, 16.125)
        self.assertAlmostEqual(lng, 120.405)
        self.assertFalse(approx)

    def test_falls_back_to_barangay_centroid_when_missing(self):
        lat, lng, approx = resolve_coordinates(None, None, "Nibaliw East")
        self.assertTrue(approx)
        self.assertNotEqual((lat, lng), (0.0, 0.0))
        self.assertGreater(lat, 16.0)

    def test_unknown_barangay_uses_san_fabian_center(self):
        lat, lng, approx = resolve_coordinates(None, None, "NonExistentBrgy")
        self.assertTrue(approx)
        self.assertEqual((lat, lng), SAN_FABIAN_CENTER)


class TestSpaceTimeEngine(unittest.TestCase):
    def _sample_rows(self):
        # 12 clustered records in Poblacion over 4 days + 4 scattered records in outlying barangays
        rows = []
        cid = 1
        for day_idx, day in enumerate(["2026-10-10", "2026-10-11", "2026-10-12", "2026-10-13"]):
            count_for_day = 2 + day_idx  # Increasing count: 2, 3, 4, 5
            for n in range(count_for_day):
                rows.append({
                    "id": cid,
                    "ticket_number": f"SF-2026-{cid:04d}",
                    "violator_name": f"Driver {cid}",
                    "barangay": "Poblacion",
                    "place_details": "Public Market Crossing",
                    "latitude": 16.1210 + n * 0.0001,
                    "longitude": 120.4030 + n * 0.0001,
                    "apprehended_at_pst": f"{day}T09:15:00+08:00",
                    "apprehended_at_utc": f"{day} 01:15:00",
                    "total_fine": 300.0,
                    "violations": "No Helmet",
                })
                cid += 1

        # Add records in other barangays (including one with missing GPS)
        for idx, brgy in enumerate(["Alacan", "Rabon", "Binday", "Cayanga"]):
            rows.append({
                "id": cid,
                "ticket_number": f"SF-2026-{cid:04d}",
                "violator_name": f"Driver {cid}",
                "barangay": brgy,
                "place_details": "Highway",
                "latitude": None if idx == 0 else 16.10 + idx * 0.02,
                "longitude": None if idx == 0 else 120.39 + idx * 0.015,
                "apprehended_at_pst": "2026-10-10T14:00:00+08:00",
                "apprehended_at_utc": "2026-10-10 06:00:00",
                "total_fine": 1000.0,
                "violations": "Muffler",
            })
            cid += 1
        return rows

    def test_space_time_returns_h3_polygons_pst_bins_and_traceable_records(self):
        rows = self._sample_rows()
        res = analyze_space_time(rows, time_step="1D", spatial_bin="h3", permutations=199)

        self.assertEqual(res["summary"]["total_records"], len(rows))
        self.assertEqual(res["summary"]["approximate_records"], 1)  # Alacan fallback
        self.assertEqual(res["summary"]["time_bins"], 4)
        self.assertGreaterEqual(res["summary"]["spatial_units"], 4)

        features = res["geojson"]["features"]
        self.assertGreater(len(features), 0)
        first = features[0]
        self.assertEqual(first["geometry"]["type"], "Polygon")
        ring = first["geometry"]["coordinates"][0]
        self.assertEqual(ring[0], ring[-1])  # Closed polygon ring

        # Verify traceability fields
        props = first["properties"]
        self.assertIn("citation_ids", props)
        self.assertIn("tickets", props)
        self.assertGreater(len(props["tickets"]), 0)
        self.assertIn("ticket_number", props["tickets"][0])
        self.assertIn("apprehended_at_pst", props["tickets"][0])
        self.assertEqual(len(res["points"]), len(rows))
        self.assertEqual(len(res["timeline"]), 4)

    def test_small_dataset_does_not_crash(self):
        rows = self._sample_rows()[:2]
        res = analyze_space_time(rows, time_step="1D", spatial_bin="fishnet", permutations=99)
        self.assertEqual(res["summary"]["total_records"], 2)
        self.assertEqual(res["geojson"]["features"][0]["geometry"]["type"], "Polygon")

    def test_spatial_analysis_aggregates_all_records(self):
        rows = self._sample_rows()
        res = analyze_spatial(rows, spatial_bin="h3", permutations=199)
        self.assertEqual(res["summary"]["total_records"], len(rows))
        self.assertEqual(res["summary"]["analysis_type"], "Spatial Getis-Ord Gi*")
        self.assertGreater(len(res["geojson"]["features"]), 0)

    def test_emerging_trend_classification(self):
        self.assertEqual(
            _classify_emerging_trend([0.2, 0.4, 2.5], [0.5, 0.4, 0.01], 0.05),
            "New Hotspot",
        )
        self.assertEqual(
            _classify_emerging_trend([2.5, 2.6, 2.7, 2.8, 2.9], [0.01] * 5, 0.05),
            "Intensifying Hotspot",
        )
        self.assertEqual(
            _classify_emerging_trend([2.5, 2.5, 2.5, 2.5, 2.5], [0.01] * 5, 0.05),
            "Persistent Hotspot",
        )
        self.assertEqual(
            _classify_emerging_trend([0.1, -0.2, 0.3], [0.8, 0.7, 0.6], 0.05),
            "No Pattern Detected",
        )


class TestFastApiEndpoints(unittest.TestCase):
    def test_space_time_endpoint_returns_valid_payload(self):
        client = TestClient(hotspot_main.app)
        sample_rows = TestSpaceTimeEngine()._sample_rows()
        with patch.object(hotspot_main, "fetch_citation_rows", return_value=sample_rows):
            resp = client.post("/api/hotspot/space-time", json={"time_step": "1D", "permutations": 99})
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertIn("geojson", data)
        self.assertIn("emerging_trends", data)
        self.assertIn("timeline", data)
        self.assertIn("points", data)
        self.assertEqual(data["summary"]["total_records"], len(sample_rows))


if __name__ == "__main__":
    unittest.main()

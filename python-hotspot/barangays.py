"""
Official 34 barangays of the Municipality of San Fabian, Pangasinan
with approximate geographic centroids (WGS84 / EPSG:4326) used only as a
fallback when an offline mobile citation was saved without a GPS fix.
"""
from typing import Optional, Tuple

SAN_FABIAN_CENTER = (16.1210, 120.4030)

# Approximate centroids within San Fabian, Pangasinan (16.08-16.17 N, 120.38-120.46 E)
SAN_FABIAN_BARANGAY_CENTROIDS = {
    "Alacan": (16.1538, 120.4152),
    "Ambalangan-Dalin": (16.1125, 120.4368),
    "Angio": (16.1062, 120.4178),
    "Anonang": (16.1228, 120.4225),
    "Aramal": (16.1182, 120.4302),
    "Bigbiga": (16.0985, 120.4235),
    "Binday": (16.1165, 120.4495),
    "Bolaoen": (16.1422, 120.4218),
    "Bolasi": (16.1356, 120.4085),
    "Cabaruan": (16.1302, 120.4142),
    "Cayanga": (16.1018, 120.3912),
    "Colisao": (16.1342, 120.4385),
    "Gomot": (16.1290, 120.4272),
    "Inmalog": (16.1055, 120.4420),
    "Inmalog Norte": (16.1105, 120.4448),
    "Lekep-Butao": (16.1140, 120.4112),
    "Lipit-Tomeeng": (16.1255, 120.4355),
    "Longos": (16.0958, 120.4045),
    "Longos Proper": (16.0975, 120.4092),
    "Longos-Amangonan-Parac-Parac Fabrica": (16.0928, 120.4155),
    "Mabilao": (16.1485, 120.4295),
    "Nibaliw Central": (16.1292, 120.3988),
    "Nibaliw East": (16.1275, 120.4032),
    "Nibaliw Magliba": (16.1332, 120.4015),
    "Nibaliw Narvarte (Nibaliw West Compound)": (16.1268, 120.3948),
    "Nibaliw Vidal (Nibaliw West Proper)": (16.1245, 120.3965),
    "Palapad": (16.1388, 120.4325),
    "Poblacion": (16.1210, 120.4030),
    "Rabon": (16.1642, 120.4265),
    "Sagud-Bahley": (16.1185, 120.3985),
    "Sobol": (16.1108, 120.4015),
    "Tempra-Guilig": (16.1162, 120.4058),
    "Tiblong": (16.1445, 120.4125),
    "Tocok": (16.1025, 120.4310),
}

_NORMALIZED_CENTROIDS = {
    name.lower().strip(): coords for name, coords in SAN_FABIAN_BARANGAY_CENTROIDS.items()
}


def resolve_coordinates(
    latitude: Optional[float],
    longitude: Optional[float],
    barangay: Optional[str],
) -> Tuple[float, float, bool]:
    """
    Return (lat, lng, is_approximate).
    Uses exact GPS when present and valid; otherwise falls back to barangay centroid
    so every citation record remains traceable on the map.
    """
    if latitude is not None and longitude is not None:
        try:
            lat = float(latitude)
            lng = float(longitude)
            if -90.0 <= lat <= 90.0 and -180.0 <= lng <= 180.0 and not (lat == 0.0 and lng == 0.0):
                return (lat, lng, False)
        except (TypeError, ValueError):
            pass

    key = (barangay or "").lower().strip()
    if key in _NORMALIZED_CENTROIDS:
        lat, lng = _NORMALIZED_CENTROIDS[key]
        return (lat, lng, True)

    # Partial prefix match fallback (e.g., "Nibaliw West" or "Nibaliw")
    for norm_name, coords in _NORMALIZED_CENTROIDS.items():
        if key and (key in norm_name or norm_name in key):
            return (coords[0], coords[1], True)

    return (SAN_FABIAN_CENTER[0], SAN_FABIAN_CENTER[1], True)

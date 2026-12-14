function getGeolocation() {
  if (typeof navigator === 'undefined') {
    return null;
  }
  try {
    const mod = require('@react-native-community/geolocation');
    return mod.default || mod;
  } catch {
    return null;
  }
}

/**
 * Attempts to read current GPS coordinates with a short timeout.
 * Returns { latitude, longitude } or null if GPS is off/unavailable (never blocks offline citation).
 */
function captureCurrentCoordinates(timeoutMs = 5000) {
  const geo = getGeolocation();
  if (!geo || typeof geo.getCurrentPosition !== 'function') {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs + 200);

    geo.getCurrentPosition(
      (pos) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({
          latitude: Number(pos.coords.latitude.toFixed(7)),
          longitude: Number(pos.coords.longitude.toFixed(7)),
        });
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(null);
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30000 }
    );
  });
}

module.exports = { captureCurrentCoordinates };

const { Platform, PermissionsAndroid } = require('react-native');

/**
 * Requests Android runtime permissions needed for:
 * - Camera (ID/OR-CR OCR)
 * - Fine Location (hotspot GPS coordinates)
 * - Bluetooth Scan/Connect (Android 12+ thermal printer)
 */
async function requestAppPermissions() {
  if (Platform.OS !== 'android') {
    return { camera: true, location: true, bluetooth: true };
  }

  const perms = [
    PermissionsAndroid.PERMISSIONS.CAMERA,
    PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
  ];

  if (Platform.Version >= 31) {
    perms.push(
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT
    );
  }

  const results = await PermissionsAndroid.requestMultiple(perms);
  const granted = (p) => results[p] === PermissionsAndroid.RESULTS.GRANTED;

  return {
    camera: granted(PermissionsAndroid.PERMISSIONS.CAMERA),
    location: granted(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION),
    bluetooth:
      Platform.Version < 31 ||
      (granted(PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN) &&
        granted(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT)),
  };
}

module.exports = { requestAppPermissions };

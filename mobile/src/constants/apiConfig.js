// Single source of truth for the backend API address.
// Change this one value when the PC's Wi-Fi IP changes.
//   - Physical phone on the same Wi-Fi: http://<PC-LAN-IP>:4000
//   - Android Emulator:                 http://10.0.2.2:4000
//   - USB with `adb reverse tcp:4000 tcp:4000`: http://localhost:4000
export const DEFAULT_API_URL = 'http://192.168.100.17:4000';

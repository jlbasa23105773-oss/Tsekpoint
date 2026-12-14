# Tsekpoint Offline-First Android Mobile App

React Native Android client for San Fabian Traffic Enforcers.

## Included Modules
- Root RN config: `index.js`, `app.json`, `babel.config.js`, `metro.config.js`.
- `src/constants/violationsSeed.js`: Offline seed of all **20 Appendix C violations and fines**.
- `src/constants/sanFabianBarangays.js`: All **34 official barangays** of San Fabian, Pangasinan.
- `src/services/localDb.js`: SQLite offline storage with per-record sync state (`pending`, `synced`, `failed`) and attempt tracking.
- `src/services/sessionStorage.js`: Offline session & saved Bluetooth printer persistence.
- `src/services/locationService.js`: Optional GPS coordinate capture for hotspot mapping.
- `src/services/syncEngine.js`: FIFO idempotent upload engine + clock offset comparison.
- `src/utils/ocrParser.js`: Assistive parser for `Name`, `License Number`, `Address`, `Plate Number`, and `Date of Birth`.
- `src/utils/permissions.js`: Android runtime permissions helper (Camera, Location, Android 12+ Bluetooth).
- `src/services/keystoreSigner.js` & `android_native/`:
  - `TsekpointKeystoreModule.kt` (ECDSA P-256 Android Keystore signing); the `TsekpointKeystorePackage.kt` lives only in `android/app/src/main/java/com/tsekpointmobile/`
  - `AndroidManifest.permissions.xml` (required Android manifest permissions)
- `src/utils/escPosTicket.js`, `src/services/printerService.js`, & `src/screens/PrinterSettingsScreen.js`: 58mm Bluetooth thermal printer discovery, test print, and ticket formatting.

## Running Logic Tests (Node, no Android SDK required)
```powershell
npm.cmd test
```

## Android Hardware Build Notes (Once Android Studio is Installed)
1. Generate/copy the `android/` Gradle wrapper folder for React Native `0.76.5`.
2. Copy `android_native/TsekpointKeystoreModule.kt` into `android/app/src/main/java/com/tsekpointmobile/`. `TsekpointKeystorePackage.kt` is already there and is registered in `MainApplication.kt`.
3. Add permissions from `android_native/AndroidManifest.permissions.xml` to `android/app/src/main/AndroidManifest.xml`.
4. Update `DEFAULT_API_URL` in `src/constants/apiConfig.js` (`http://10.0.2.2:4000` for Emulator, or `http://<PC-LAN-IP>:4000` for physical phone).
5. Run `& "D:\npm.cmd" run android`.

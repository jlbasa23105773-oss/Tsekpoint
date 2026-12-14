import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  ScrollView,
  TouchableOpacity,
  Modal,
  FlatList,
  StyleSheet,
  Alert,
} from 'react-native';
import SignatureScreen from 'react-native-signature-canvas';
import { getCachedViolations, saveCitationOffline } from '../services/localDb';
import { signCitationWithKeystore } from '../services/keystoreSigner';
import { generateUuidV4, nowPstIso } from '../utils/pstTime';
import { listPairedPrinters, printCitationTicket } from '../services/printerService';
import { loadSelectedPrinter } from '../services/sessionStorage';
import { captureCurrentCoordinates } from '../services/locationService';
import { SAN_FABIAN_BARANGAYS } from '../constants/sanFabianBarangays';

/**
 * Editable Verification & Citation Issuance Screen.
 * Enforcer verifies/corrects OCR-extracted fields, picks an official San Fabian barangay,
 * attaches optional GPS coordinates, selects violations from SQLite,
 * captures violator digital signature, signs via Keystore, saves offline, and prints.
 */
export default function CitationFormScreen({ initialData = {}, session, onSaved, onCancel }) {
  const [violatorName, setViolatorName] = useState(initialData.name || '');
  const [licenseNumber, setLicenseNumber] = useState(initialData.licenseNumber || '');
  const [address, setAddress] = useState(initialData.address || '');
  const [plateNumber, setPlateNumber] = useState(initialData.plateNumber || '');
  const [dateOfBirth, setDateOfBirth] = useState(initialData.dateOfBirth || '');
  const [vehicleType, setVehicleType] = useState('Motorcycle');
  const [barangay, setBarangay] = useState('');
  const [placeDetails, setPlaceDetails] = useState('');
  const [coords, setCoords] = useState(null);

  const [barangayModalOpen, setBarangayModalOpen] = useState(false);
  const [barangaySearch, setBarangaySearch] = useState('');

  const [violationsList, setViolationsList] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [signatureBase64, setSignatureBase64] = useState('');
  const [apprehendedAtPst] = useState(() => nowPstIso());
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    getCachedViolations().then(setViolationsList).catch(() => {});
    captureCurrentCoordinates().then((c) => {
      if (c) setCoords(c);
    });
  }, []);

  const filteredBarangays = useMemo(() => {
    const q = barangaySearch.trim().toLowerCase();
    if (!q) return SAN_FABIAN_BARANGAYS;
    return SAN_FABIAN_BARANGAYS.filter((b) => b.toLowerCase().includes(q));
  }, [barangaySearch]);

  function toggleViolation(id) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  const selectedViolations = violationsList.filter((v) => selectedIds.includes(v.id));
  const totalFine = selectedViolations.reduce((sum, v) => sum + Number(v.fine_amount), 0);

  async function refreshGps() {
    const c = await captureCurrentCoordinates(6000);
    if (c) {
      setCoords(c);
    } else {
      Alert.alert('GPS Unavailable', 'Proceeding with barangay name only.');
    }
  }

  async function handleSaveAndPrint(shouldPrint) {
    if (!violatorName.trim() || !licenseNumber.trim() || !address.trim() || !plateNumber.trim() || !barangay.trim()) {
      Alert.alert('Missing Fields', 'Please verify and fill in all required driver, vehicle, and barangay fields.');
      return;
    }
    if (selectedIds.length === 0) {
      Alert.alert('No Violation Selected', 'Select at least one traffic violation.');
      return;
    }
    if (!signatureBase64) {
      Alert.alert('Signature Required', "Capture the violator's digital signature before saving.");
      return;
    }

    setSaving(true);
    try {
      const citationUuid = generateUuidV4();
      const recordBase = {
        citationUuid,
        deviceId: session.deviceId,
        enforcerId: session.user.id,
        violatorName: violatorName.trim(),
        address: address.trim(),
        licenseNumber: licenseNumber.trim().toUpperCase(),
        plateNumber: plateNumber.trim().toUpperCase(),
        dateOfBirth: dateOfBirth.trim() || null,
        vehicleType: vehicleType.trim(),
        ocrUsed: Boolean(initialData.ocrUsed),
        barangay: barangay.trim(),
        placeDetails: placeDetails.trim() || null,
        latitude: coords?.latitude ?? null,
        longitude: coords?.longitude ?? null,
        apprehendedAtPst,
        violationIds: selectedIds,
        violatorSignatureBase64: signatureBase64,
        totalFine,
      };

      let payloadSignature = null;
      try {
        payloadSignature = await signCitationWithKeystore(recordBase);
      } catch (_err) {
        // Record still saves offline; server will flag if native keystore is unlinked
      }

      await saveCitationOffline({ ...recordBase, payloadSignature });

      if (shouldPrint) {
        try {
          const savedPrinter = await loadSelectedPrinter();
          let printerAddr = savedPrinter?.address || null;
          if (!printerAddr) {
            const printers = await listPairedPrinters();
            printerAddr = printers?.[0]?.address || null;
          }

          if (printerAddr) {
            await printCitationTicket(printerAddr, {
              ...recordBase,
              violations: selectedViolations,
            });
          } else {
            Alert.alert('Saved Offline', 'No paired Bluetooth thermal printer found.');
          }
        } catch (printErr) {
          Alert.alert('Saved Offline (Print Warning)', printErr.message);
        }
      }

      onSaved(citationUuid);
    } catch (err) {
      Alert.alert('Save Error', err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.header}>
        {initialData.ocrUsed ? 'Verify OCR Extracted Details' : 'Manual Citation Entry'}
      </Text>
      <Text style={styles.timestamp}>Apprehension Time (PST, Read-Only): {apprehendedAtPst}</Text>

      <Text style={styles.label}>Violator Name *</Text>
      <TextInput style={styles.input} value={violatorName} onChangeText={setViolatorName} />

      <Text style={styles.label}>License Number *</Text>
      <TextInput style={styles.input} value={licenseNumber} onChangeText={setLicenseNumber} autoCapitalize="characters" />

      <Text style={styles.label}>Address *</Text>
      <TextInput style={styles.input} value={address} onChangeText={setAddress} />

      <Text style={styles.label}>Plate Number *</Text>
      <TextInput style={styles.input} value={plateNumber} onChangeText={setPlateNumber} autoCapitalize="characters" />

      <Text style={styles.label}>Date of Birth (YYYY-MM-DD)</Text>
      <TextInput style={styles.input} value={dateOfBirth} onChangeText={setDateOfBirth} placeholder="1995-05-20" />

      <Text style={styles.label}>Vehicle Type *</Text>
      <TextInput style={styles.input} value={vehicleType} onChangeText={setVehicleType} />

      <Text style={styles.label}>Place of Apprehension (San Fabian Barangay) *</Text>
      <TouchableOpacity style={styles.pickerBtn} onPress={() => setBarangayModalOpen(true)}>
        <Text style={barangay ? styles.pickerText : styles.pickerPlaceholder}>
          {barangay || 'Tap to select San Fabian barangay...'}
        </Text>
      </TouchableOpacity>

      <View style={styles.gpsRow}>
        <Text style={styles.gpsText}>
          GPS: {coords ? `${coords.latitude}, ${coords.longitude}` : 'Not captured (optional)'}
        </Text>
        <TouchableOpacity onPress={refreshGps}>
          <Text style={styles.gpsRefresh}>Refresh GPS</Text>
        </TouchableOpacity>
      </View>

      <Text style={styles.label}>Landmark / Street Details</Text>
      <TextInput style={styles.input} value={placeDetails} onChangeText={setPlaceDetails} />

      <Text style={styles.sectionTitle}>Select Violations (Total: PHP {totalFine.toFixed(2)})</Text>
      {violationsList.map((v) => {
        const checked = selectedIds.includes(v.id);
        return (
          <TouchableOpacity
            key={v.id}
            style={[styles.violationRow, checked && styles.violationRowSelected]}
            onPress={() => toggleViolation(v.id)}
          >
            <Text style={styles.violationText}>
              {checked ? '[x] ' : '[ ] '}
              {v.violation_name}
            </Text>
            <Text style={styles.fineText}>PHP {Number(v.fine_amount).toFixed(0)}</Text>
          </TouchableOpacity>
        );
      })}

      <Text style={styles.sectionTitle}>Violator Digital Signature</Text>
      <View style={styles.sigBox}>
        <SignatureScreen
          onOK={(sig) => setSignatureBase64(sig)}
          onEmpty={() => setSignatureBase64('')}
          descriptionText="Sign inside box and tap Confirm"
          confirmText="Confirm Signature"
          clearText="Clear"
        />
      </View>

      <TouchableOpacity style={styles.primaryBtn} onPress={() => handleSaveAndPrint(true)} disabled={saving}>
        <Text style={styles.btnText}>{saving ? 'Saving...' : 'Save Offline & Print Ticket'}</Text>
      </TouchableOpacity>

      <TouchableOpacity style={styles.secondaryBtn} onPress={() => handleSaveAndPrint(false)} disabled={saving}>
        <Text style={styles.secondaryText}>Save Offline Only</Text>
      </TouchableOpacity>

      <TouchableOpacity style={styles.linkBtn} onPress={onCancel}>
        <Text style={styles.linkText}>Cancel</Text>
      </TouchableOpacity>

      <Modal visible={barangayModalOpen} animationType="slide" onRequestClose={() => setBarangayModalOpen(false)}>
        <View style={styles.modalWrap}>
          <Text style={styles.modalTitle}>Select Barangay (San Fabian)</Text>
          <TextInput
            style={styles.input}
            placeholder="Search barangay..."
            value={barangaySearch}
            onChangeText={setBarangaySearch}
          />
          <FlatList
            data={filteredBarangays}
            keyExtractor={(item) => item}
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.brgyItem}
                onPress={() => {
                  setBarangay(item);
                  setBarangayModalOpen(false);
                }}
              >
                <Text style={styles.brgyText}>{item}</Text>
              </TouchableOpacity>
            )}
          />
          <TouchableOpacity style={styles.secondaryBtn} onPress={() => setBarangayModalOpen(false)}>
            <Text style={styles.secondaryText}>Close</Text>
          </TouchableOpacity>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  content: { padding: 18, paddingBottom: 40 },
  header: { fontSize: 20, fontWeight: 'bold', color: '#14365d' },
  timestamp: { fontSize: 12, color: '#475569', marginBottom: 12 },
  label: { fontSize: 13, fontWeight: '600', color: '#334155', marginTop: 8, marginBottom: 4 },
  input: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 6, padding: 10 },
  pickerBtn: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 6, padding: 12 },
  pickerText: { color: '#0f172a', fontWeight: '500' },
  pickerPlaceholder: { color: '#94a3b8' },
  gpsRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  gpsText: { fontSize: 12, color: '#64748b' },
  gpsRefresh: { fontSize: 12, color: '#14365d', fontWeight: '600' },
  sectionTitle: { fontSize: 15, fontWeight: 'bold', color: '#14365d', marginTop: 18, marginBottom: 8 },
  violationRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: '#fff',
    padding: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    marginBottom: 6,
  },
  violationRowSelected: { borderColor: '#14365d', backgroundColor: '#e0f2fe' },
  violationText: { flex: 1, fontSize: 13, color: '#0f172a' },
  fineText: { fontSize: 13, fontWeight: 'bold', color: '#14365d' },
  sigBox: { height: 220, borderWidth: 1, borderColor: '#cbd5e1', borderRadius: 6, overflow: 'hidden', marginBottom: 16 },
  primaryBtn: { backgroundColor: '#14365d', padding: 14, borderRadius: 8, alignItems: 'center', marginBottom: 10 },
  btnText: { color: '#fff', fontWeight: 'bold', fontSize: 15 },
  secondaryBtn: { backgroundColor: '#e2e8f0', padding: 12, borderRadius: 8, alignItems: 'center', marginBottom: 10 },
  secondaryText: { color: '#1e293b', fontWeight: '600' },
  linkBtn: { padding: 10, alignItems: 'center' },
  linkText: { color: '#64748b' },
  modalWrap: { flex: 1, padding: 18, backgroundColor: '#f8fafc', gap: 10 },
  modalTitle: { fontSize: 18, fontWeight: 'bold', color: '#14365d' },
  brgyItem: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#e2e8f0' },
  brgyText: { fontSize: 15, color: '#0f172a' },
});

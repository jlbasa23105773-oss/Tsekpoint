import React, { useEffect, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet, Alert } from 'react-native';
import { listPairedPrinters, printTestTicket } from '../services/printerService';
import { loadSelectedPrinter, saveSelectedPrinter } from '../services/sessionStorage';

export default function PrinterSettingsScreen({ onBack }) {
  const [devices, setDevices] = useState([]);
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    loadSelectedPrinter().then(setSelected).catch(() => {});
    refreshDevices();
  }, []);

  async function refreshDevices() {
    setLoading(true);
    try {
      const paired = await listPairedPrinters();
      setDevices(paired || []);
    } catch (err) {
      Alert.alert('Bluetooth Error', err.message);
    } finally {
      setLoading(false);
    }
  }

  async function selectPrinter(device) {
    const info = { name: device.name || 'Thermal Printer', address: device.address };
    await saveSelectedPrinter(info);
    setSelected(info);
    Alert.alert('Printer Saved', `Default printer set to ${info.name} (${info.address}).`);
  }

  async function handleTestPrint() {
    if (!selected?.address) {
      Alert.alert('No Printer Selected', 'Tap a paired Bluetooth printer first.');
      return;
    }
    try {
      await printTestTicket(selected.address);
      Alert.alert('Printed', 'Test ticket sent to thermal printer.');
    } catch (err) {
      Alert.alert('Print Failed', err.message);
    }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.header}>Bluetooth Thermal Printer</Text>
      <Text style={styles.sub}>
        Selected: {selected ? `${selected.name} (${selected.address})` : 'None'}
      </Text>

      <View style={styles.row}>
        <TouchableOpacity style={styles.btn} onPress={refreshDevices} disabled={loading}>
          <Text style={styles.btnText}>{loading ? 'Scanning...' : 'Refresh Paired Devices'}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.testBtn} onPress={handleTestPrint}>
          <Text style={styles.btnText}>Test Print</Text>
        </TouchableOpacity>
      </View>

      <FlatList
        data={devices}
        keyExtractor={(item) => item.address}
        renderItem={({ item }) => {
          const isCurrent = selected?.address === item.address;
          return (
            <TouchableOpacity
              style={[styles.card, isCurrent && styles.cardActive]}
              onPress={() => selectPrinter(item)}
            >
              <Text style={styles.name}>{item.name || 'Unnamed Bluetooth Device'}</Text>
              <Text style={styles.addr}>{item.address}</Text>
            </TouchableOpacity>
          );
        }}
        ListEmptyComponent={
          <Text style={styles.empty}>
            No paired Bluetooth devices found. Pair your 58mm printer in Android Bluetooth settings first.
          </Text>
        }
      />

      <TouchableOpacity style={styles.backBtn} onPress={onBack}>
        <Text style={styles.backText}>Back to Dashboard</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 18, backgroundColor: '#f8fafc' },
  header: { fontSize: 20, fontWeight: 'bold', color: '#14365d' },
  sub: { fontSize: 13, color: '#475569', marginBottom: 12 },
  row: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  btn: { flex: 1, backgroundColor: '#14365d', padding: 11, borderRadius: 8, alignItems: 'center' },
  testBtn: { backgroundColor: '#15803d', paddingHorizontal: 16, paddingVertical: 11, borderRadius: 8, alignItems: 'center' },
  btnText: { color: '#fff', fontWeight: 'bold', fontSize: 13 },
  card: { backgroundColor: '#fff', padding: 12, borderRadius: 8, borderWidth: 1, borderColor: '#cbd5e1', marginBottom: 8 },
  cardActive: { borderColor: '#14365d', backgroundColor: '#e0f2fe' },
  name: { fontWeight: 'bold', color: '#0f172a' },
  addr: { fontSize: 12, color: '#64748b' },
  empty: { textAlign: 'center', color: '#64748b', marginTop: 32 },
  backBtn: { padding: 12, alignItems: 'center' },
  backText: { color: '#14365d', fontWeight: '600' },
});

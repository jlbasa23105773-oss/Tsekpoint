import React, { useEffect, useState } from 'react';
import { View, Text, FlatList, TouchableOpacity, StyleSheet } from 'react-native';
import { getAllLocalCitations } from '../services/localDb';

export default function SyncQueueScreen({ syncEngine, onBack }) {
  const [records, setRecords] = useState([]);
  const [syncing, setSyncing] = useState(false);
  const [summary, setSummary] = useState('');

  async function refreshList() {
    const list = await getAllLocalCitations();
    setRecords(list);
  }

  useEffect(() => {
    refreshList();
  }, []);

  async function handleManualSync() {
    setSyncing(true);
    try {
      const result = await syncEngine.syncPending();
      setSummary(`Synced: ${result.synced}, Failed: ${result.failed}, Clock Diff: ${Math.round(result.clockDiffMs / 1000)}s`);
      await refreshList();
    } finally {
      setSyncing(false);
    }
  }

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={styles.header}>Local Sync Queue</Text>
        <TouchableOpacity style={styles.syncBtn} onPress={handleManualSync} disabled={syncing}>
          <Text style={styles.syncBtnText}>{syncing ? 'Syncing...' : 'Sync Now'}</Text>
        </TouchableOpacity>
      </View>

      {summary ? <Text style={styles.summary}>{summary}</Text> : null}

      <FlatList
        data={records}
        keyExtractor={(item) => item.citation_uuid}
        renderItem={({ item }) => (
          <View style={styles.card}>
            <View style={styles.cardTop}>
              <Text style={styles.name}>{item.violator_name}</Text>
              <Text style={[styles.badge, styles[`badge_${item.sync_status}`]]}>
                {item.sync_status.toUpperCase()}
              </Text>
            </View>
            <Text style={styles.meta}>Plate: {item.plate_number} | Brgy: {item.barangay}</Text>
            <Text style={styles.meta}>Time: {item.apprehended_at_pst}</Text>
            <Text style={styles.meta}>
              Attempts: {item.upload_attempts} {item.server_ticket_number ? `| Ticket: ${item.server_ticket_number}` : ''}
            </Text>
            {item.last_error ? <Text style={styles.error}>Last Error: {item.last_error}</Text> : null}
          </View>
        )}
        ListEmptyComponent={<Text style={styles.empty}>No offline citations saved yet.</Text>}
      />

      <TouchableOpacity style={styles.backBtn} onPress={onBack}>
        <Text style={styles.backText}>Back to Dashboard</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 16, backgroundColor: '#f8fafc' },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  header: { fontSize: 20, fontWeight: 'bold', color: '#14365d' },
  syncBtn: { backgroundColor: '#14365d', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 6 },
  syncBtnText: { color: '#fff', fontWeight: 'bold' },
  summary: { backgroundColor: '#e0f2fe', color: '#0369a1', padding: 8, borderRadius: 6, marginBottom: 10, fontSize: 12 },
  card: { backgroundColor: '#fff', padding: 12, borderRadius: 8, marginBottom: 8, borderWidth: 1, borderColor: '#e2e8f0' },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  name: { fontWeight: 'bold', fontSize: 15, color: '#0f172a' },
  badge: { fontSize: 11, fontWeight: 'bold', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 },
  badge_pending: { backgroundColor: '#fef3c7', color: '#92400e' },
  badge_synced: { backgroundColor: '#dcfce7', color: '#166534' },
  badge_failed: { backgroundColor: '#fee2e2', color: '#991b1b' },
  meta: { fontSize: 12, color: '#475569' },
  error: { fontSize: 12, color: '#b91c1c', marginTop: 4 },
  empty: { textAlign: 'center', color: '#64748b', marginTop: 40 },
  backBtn: { padding: 12, alignItems: 'center' },
  backText: { color: '#14365d', fontWeight: '600' },
});

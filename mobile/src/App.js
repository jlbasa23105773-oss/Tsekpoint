import React, { useEffect, useMemo, useState } from 'react';
import { SafeAreaView, View, Text, TouchableOpacity, StyleSheet, Alert } from 'react-native';
import NetInfo from '@react-native-community/netinfo';

import LoginScreen from './screens/LoginScreen';
import OcrCaptureScreen from './screens/OcrCaptureScreen';
import CitationFormScreen from './screens/CitationFormScreen';
import SyncQueueScreen from './screens/SyncQueueScreen';
import PrinterSettingsScreen from './screens/PrinterSettingsScreen';
import localDb from './services/localDb';
import { createSyncEngine } from './services/syncEngine';
import { clearSession, loadSession, saveSession } from './services/sessionStorage';
import { requestAppPermissions } from './utils/permissions';
import { DEFAULT_API_URL } from './constants/apiConfig';

export default function App() {
  const [session, setSession] = useState(null);
  const [booting, setBooting] = useState(true);
  const [screen, setScreen] = useState('dashboard');
  const [ocrDraft, setOcrDraft] = useState(null);
  const [isOnline, setIsOnline] = useState(false);

  const activeApiUrl = session?.apiBaseUrl || DEFAULT_API_URL;

  const syncEngine = useMemo(
    () =>
      createSyncEngine({
        store: localDb,
        apiBaseUrl: activeApiUrl,
        getToken: async () => session?.token || null,
      }),
    [session, activeApiUrl]
  );

  // Restore offline session & request Android runtime permissions on launch
  useEffect(() => {
    loadSession()
      .then((saved) => {
        if (saved?.token && saved?.user) setSession(saved);
      })
      .finally(() => setBooting(false));

    requestAppPermissions().catch(() => {});
  }, []);

  // Automatic background synchronization when connectivity is restored
  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener((state) => {
      const connected = Boolean(state.isConnected && state.isInternetReachable !== false);
      setIsOnline(connected);
      if (connected && session?.token) {
        syncEngine.syncPending().catch(() => {});
      }
    });
    return () => unsubscribe();
  }, [session, syncEngine]);

  // Refresh local violations reference table when online after login
  useEffect(() => {
    if (!session?.token || !isOnline) return;
    fetch(`${activeApiUrl}/api/references/violations`, {
      headers: { Authorization: `Bearer ${session.token}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.violations?.length) {
          return localDb.replaceCachedViolations(data.violations);
        }
        return null;
      })
      .catch(() => {});
  }, [session, isOnline, activeApiUrl]);

  async function handleAuthenticated(newSession) {
    await saveSession(newSession);
    setSession(newSession);
  }

  async function handleSignOut() {
    await clearSession();
    setSession(null);
    setScreen('dashboard');
  }

  if (booting) {
    return (
      <SafeAreaView style={styles.root}>
        <View style={styles.dash}>
          <Text style={styles.title}>Loading Tsekpoint...</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!session) {
    return (
      <SafeAreaView style={styles.root}>
        <LoginScreen defaultApiUrl={DEFAULT_API_URL} onAuthenticated={handleAuthenticated} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.root}>
      {screen === 'dashboard' && (
        <View style={styles.dash}>
          <Text style={styles.title}>Tsekpoint Enforcer</Text>
          <Text style={styles.sub}>
            {session.user.fullName} | Network: {isOnline ? 'ONLINE' : 'OFFLINE'}
          </Text>

          <TouchableOpacity style={styles.primaryBtn} onPress={() => setScreen('ocr')}>
            <Text style={styles.btnText}>Issue Citation (OCR Scan)</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.secondaryBtn}
            onPress={() => {
              setOcrDraft({ ocrUsed: false });
              setScreen('form');
            }}
          >
            <Text style={styles.secondaryText}>Issue Citation (Manual Entry)</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.secondaryBtn} onPress={() => setScreen('queue')}>
            <Text style={styles.secondaryText}>View Sync Queue &amp; Status</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.secondaryBtn} onPress={() => setScreen('printer')}>
            <Text style={styles.secondaryText}>Bluetooth Thermal Printer Settings</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.logoutBtn} onPress={handleSignOut}>
            <Text style={styles.logoutText}>Sign Out</Text>
          </TouchableOpacity>
        </View>
      )}

      {screen === 'ocr' && (
        <OcrCaptureScreen
          onCancel={() => setScreen('dashboard')}
          onProceedToForm={(extracted) => {
            setOcrDraft(extracted);
            setScreen('form');
          }}
        />
      )}

      {screen === 'form' && (
        <CitationFormScreen
          initialData={ocrDraft || {}}
          session={session}
          onCancel={() => setScreen('dashboard')}
          onSaved={(uuid) => {
            Alert.alert('Citation Saved', `Saved offline (${uuid.slice(0, 8)}). Will sync automatically when online.`);
            setScreen('dashboard');
            if (isOnline) {
              syncEngine.syncPending().catch(() => {});
            }
          }}
        />
      )}

      {screen === 'queue' && (
        <SyncQueueScreen syncEngine={syncEngine} onBack={() => setScreen('dashboard')} />
      )}

      {screen === 'printer' && (
        <PrinterSettingsScreen onBack={() => setScreen('dashboard')} />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#f8fafc' },
  dash: { flex: 1, padding: 24, justifyContent: 'center' },
  title: { fontSize: 24, fontWeight: 'bold', color: '#14365d', textAlign: 'center' },
  sub: { fontSize: 13, color: '#475569', textAlign: 'center', marginBottom: 28 },
  primaryBtn: { backgroundColor: '#14365d', padding: 16, borderRadius: 8, alignItems: 'center', marginBottom: 12 },
  btnText: { color: '#fff', fontWeight: 'bold', fontSize: 16 },
  secondaryBtn: { backgroundColor: '#e2e8f0', padding: 14, borderRadius: 8, alignItems: 'center', marginBottom: 12 },
  secondaryText: { color: '#1e293b', fontWeight: '600', fontSize: 15 },
  logoutBtn: { padding: 12, alignItems: 'center', marginTop: 16 },
  logoutText: { color: '#b91c1c', fontWeight: '600' },
});

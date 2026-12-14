import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Alert } from 'react-native';
import { getOrCreateDevicePublicKeyPem } from '../services/keystoreSigner';
import { DEFAULT_API_URL } from '../constants/apiConfig';

export default function LoginScreen({ defaultApiUrl, onAuthenticated }) {
  const [apiUrl, setApiUrl] = useState(defaultApiUrl || DEFAULT_API_URL);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [deviceId, setDeviceId] = useState('android-enforcer-01');
  const [loading, setLoading] = useState(false);

  async function handleLogin() {
    const cleanApiUrl = apiUrl.trim().replace(/\/+$/, '');
    if (!cleanApiUrl || !username.trim() || !password) {
      Alert.alert('Required', 'Enter server URL, username, and password.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`${cleanApiUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Login failed');
      if (data.user.role !== 'enforcer') {
        throw new Error('Only traffic enforcer accounts may sign in on the mobile app.');
      }

      // Register Android Keystore public key for tamper-evident citation signatures
      try {
        const publicKeyPem = await getOrCreateDevicePublicKeyPem();
        await fetch(`${cleanApiUrl}/api/auth/register-device-key`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${data.token}`,
          },
          body: JSON.stringify({ deviceId, publicKeyPem }),
        });
      } catch (_keystoreErr) {
        // Non-blocking if running on dev simulator without native keystore bridge
      }

      onAuthenticated({ token: data.token, user: data.user, deviceId, apiBaseUrl: cleanApiUrl });
    } catch (err) {
      Alert.alert('Sign In Error', err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>TSEKPOINT ENFORCER</Text>
      <Text style={styles.subtitle}>Municipality of San Fabian — Offline-First Citation App</Text>

      <Text style={styles.label}>Backend Server URL (Wi-Fi IP or USB localhost)</Text>
      <TextInput
        style={styles.input}
        placeholder="http://192.168.100.17:4000"
        autoCapitalize="none"
        autoCorrect={false}
        value={apiUrl}
        onChangeText={setApiUrl}
      />
      <TextInput
        style={styles.input}
        placeholder="Username (e.g. enforcer1)"
        autoCapitalize="none"
        value={username}
        onChangeText={setUsername}
      />
      <TextInput
        style={styles.input}
        placeholder="Password"
        secureTextEntry
        value={password}
        onChangeText={setPassword}
      />
      <TextInput
        style={styles.input}
        placeholder="Device ID"
        value={deviceId}
        onChangeText={setDeviceId}
      />

      <TouchableOpacity style={styles.button} onPress={handleLogin} disabled={loading}>
        <Text style={styles.buttonText}>{loading ? 'Signing In...' : 'Sign In'}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: '#f5f7fa' },
  title: { fontSize: 24, fontWeight: 'bold', color: '#14365d', textAlign: 'center' },
  subtitle: { fontSize: 13, color: '#555', textAlign: 'center', marginBottom: 20 },
  label: { fontSize: 12, fontWeight: '600', color: '#475569', marginBottom: 4 },
  input: {
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 8,
    padding: 12,
    marginBottom: 12,
  },
  button: { backgroundColor: '#14365d', padding: 14, borderRadius: 8, alignItems: 'center' },
  buttonText: { color: '#fff', fontWeight: 'bold', fontSize: 16 },
});

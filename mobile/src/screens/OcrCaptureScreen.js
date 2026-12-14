import React, { useState } from 'react';
import { View, Text, TouchableOpacity, Image, StyleSheet, Alert } from 'react-native';
import { launchCamera } from 'react-native-image-picker';
import TextRecognition from '@react-native-ml-kit/text-recognition';
import { parseIdOcrText } from '../utils/ocrParser';

/**
 * Assistive OCR Capture Screen.
 * Guides the enforcer to capture a clear ID/OR-CR image, supports retakes,
 * and forwards extracted fields to the editable verification screen.
 */
export default function OcrCaptureScreen({ onProceedToForm, onCancel }) {
  const [imageUri, setImageUri] = useState(null);
  const [processing, setProcessing] = useState(false);

  async function captureAndScan() {
    const result = await launchCamera({
      mediaType: 'photo',
      quality: 0.9,
      saveToPhotos: false,
    });

    if (result.didCancel || !result.assets?.[0]?.uri) {
      return;
    }

    const uri = result.assets[0].uri;
    setImageUri(uri);
    setProcessing(true);

    try {
      const ocrResult = await TextRecognition.recognize(uri);
      const parsed = parseIdOcrText(ocrResult?.text || '');
      onProceedToForm({
        ...parsed,
        ocrUsed: true,
        rawOcrText: ocrResult?.text || '',
      });
    } catch (err) {
      Alert.alert(
        'OCR Extraction Failed',
        'You can retake a clearer photo or proceed with manual entry.',
        [
          { text: 'Retake', style: 'cancel' },
          { text: 'Manual Entry', onPress: () => onProceedToForm({ ocrUsed: false }) },
        ]
      );
    } finally {
      setProcessing(false);
    }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.header}>Scan Driver's License or OR/CR</Text>
      <Text style={styles.guide}>
        Avoid glare, shadows, and motion blur. All extracted fields remain editable on the next screen.
      </Text>

      {imageUri ? (
        <Image source={{ uri: imageUri }} style={styles.preview} resizeMode="contain" />
      ) : (
        <View style={styles.placeholder}>
          <Text style={styles.placeholderText}>No ID photo captured yet</Text>
        </View>
      )}

      <TouchableOpacity style={styles.primaryBtn} onPress={captureAndScan} disabled={processing}>
        <Text style={styles.btnText}>
          {processing ? 'Extracting Text...' : imageUri ? 'Retake & Scan ID' : 'Capture ID Photo'}
        </Text>
      </TouchableOpacity>

      <TouchableOpacity
        style={styles.secondaryBtn}
        onPress={() => onProceedToForm({ ocrUsed: false })}
        disabled={processing}
      >
        <Text style={styles.secondaryText}>Skip OCR — Manual Entry</Text>
      </TouchableOpacity>

      <TouchableOpacity style={styles.linkBtn} onPress={onCancel}>
        <Text style={styles.linkText}>Back to Dashboard</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20, backgroundColor: '#f8fafc' },
  header: { fontSize: 20, fontWeight: 'bold', color: '#14365d', marginBottom: 6 },
  guide: { fontSize: 13, color: '#475569', marginBottom: 16 },
  preview: { height: 220, borderRadius: 8, backgroundColor: '#000', marginBottom: 16 },
  placeholder: {
    height: 220,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#94a3b8',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  placeholderText: { color: '#64748b' },
  primaryBtn: { backgroundColor: '#14365d', padding: 14, borderRadius: 8, alignItems: 'center', marginBottom: 10 },
  btnText: { color: '#fff', fontWeight: 'bold', fontSize: 15 },
  secondaryBtn: { backgroundColor: '#e2e8f0', padding: 12, borderRadius: 8, alignItems: 'center', marginBottom: 10 },
  secondaryText: { color: '#1e293b', fontWeight: '600' },
  linkBtn: { padding: 10, alignItems: 'center' },
  linkText: { color: '#14365d', fontWeight: '600' },
});

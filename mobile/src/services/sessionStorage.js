function getAsyncStorage() {
  try {
    const mod = require('@react-native-async-storage/async-storage');
    return mod.default || mod;
  } catch {
    return null;
  }
}

const SESSION_KEY = '@tsekpoint_session_v1';
const PRINTER_KEY = '@tsekpoint_printer_v1';

async function saveSession(session) {
  const storage = getAsyncStorage();
  if (!storage) return;
  await storage.setItem(SESSION_KEY, JSON.stringify(session));
}

async function loadSession() {
  const storage = getAsyncStorage();
  if (!storage) return null;
  const raw = await storage.getItem(SESSION_KEY);
  return raw ? JSON.parse(raw) : null;
}

async function clearSession() {
  const storage = getAsyncStorage();
  if (!storage) return;
  await storage.removeItem(SESSION_KEY);
}

async function saveSelectedPrinter(printer) {
  const storage = getAsyncStorage();
  if (!storage) return;
  await storage.setItem(PRINTER_KEY, JSON.stringify(printer));
}

async function loadSelectedPrinter() {
  const storage = getAsyncStorage();
  if (!storage) return null;
  const raw = await storage.getItem(PRINTER_KEY);
  return raw ? JSON.parse(raw) : null;
}

module.exports = {
  saveSession,
  loadSession,
  clearSession,
  saveSelectedPrinter,
  loadSelectedPrinter,
};

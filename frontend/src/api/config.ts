import {Platform} from 'react-native';
import {kvGet, kvSet} from '../storage/kv';

const URL_STORAGE_KEY = 'edith_server_url';
const TOKEN_STORAGE_KEY = 'edith_auth_token';

/**
 * Default backend URL:
 * - Windows Desktop / USB adb-reversed Android: 127.0.0.1:18425
 * - Android Emulator fallback: 10.0.2.2:18425
 */
export function getDefaultApiBase(): string {
  return 'http://127.0.0.1:18425';
}

export function getApiBase(): string {
  const saved = kvGet(URL_STORAGE_KEY);
  if (saved && saved.trim()) {
    return saved.trim().replace(/\/+$/, '');
  }
  return getDefaultApiBase();
}

export function setApiBase(url: string): void {
  const cleaned = url.trim().replace(/\/+$/, '');
  kvSet(URL_STORAGE_KEY, cleaned || null);
}

export function getAuthToken(): string | null {
  return kvGet(TOKEN_STORAGE_KEY);
}

export function setAuthToken(token: string | null): void {
  const cleaned = token?.trim() || null;
  kvSet(TOKEN_STORAGE_KEY, cleaned);
}

export function getWsUrl(): string {
  const base = getApiBase();
  if (base.startsWith('https://')) {
    return base.replace(/^https:\/\//, 'wss://') + '/ws/events';
  }
  return base.replace(/^http:\/\//, 'ws://') + '/ws/events';
}

async function probeHealthUrl(baseUrl: string, timeoutMs = 1800): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/health`, {signal: controller.signal});
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Probes candidate server URLs (saved URL -> USB/Local 127.0.0.1 -> Android Emulator 10.0.2.2)
 * and persists the first reachable URL so physical USB phones and emulators connect automatically.
 */
export async function autoProbeApiBase(): Promise<string | null> {
  const candidates: string[] = [];
  const saved = kvGet(URL_STORAGE_KEY);
  if (saved && saved.trim()) {
    candidates.push(saved.trim().replace(/\/+$/, ''));
  }
  candidates.push('http://127.0.0.1:18425');
  if (Platform.OS === 'android') {
    candidates.push('http://10.0.2.2:18425');
  }

  const unique = Array.from(new Set(candidates));
  for (const url of unique) {
    if (await probeHealthUrl(url)) {
      if (url !== saved) {
        setApiBase(url);
      }
      return url;
    }
  }
  return null;
}

import {Platform} from 'react-native';
import {kvGet, kvSet} from '../storage/kv';

const URL_STORAGE_KEY = 'edith_server_url';
const TOKEN_STORAGE_KEY = 'edith_auth_token';

/**
 * Default backend URL:
 * - Windows Desktop: 127.0.0.1:18425 (local Python backend)
 * - Android Emulator: 10.0.2.2:18425 (unless user sets PC LAN IP in Connection Settings)
 * - iOS Simulator / Device: 127.0.0.1:18425 (unless user sets PC LAN IP)
 */
export function getDefaultApiBase(): string {
  if (Platform.OS === 'android') {
    return 'http://10.0.2.2:18425';
  }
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

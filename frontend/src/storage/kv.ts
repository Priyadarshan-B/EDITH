import AsyncStorage from '@react-native-async-storage/async-storage';

const memoryCache = new Map<string, string>();
let hydrated = false;

const KNOWN_KEYS = [
  'edith_server_url',
  'edith_auth_token',
  'edith_voice_pack',
  'edith_voice_rate',
  'edith_tts_enabled',
];

/**
 * Hydrates persisted settings into a fast O(1) synchronous in-memory map on startup.
 */
export async function hydrateStorage(): Promise<void> {
  if (hydrated) return;
  try {
    const pairs = await AsyncStorage.multiGet(KNOWN_KEYS);
    for (const [k, v] of pairs) {
      if (v !== null) {
        memoryCache.set(k, v);
      }
    }
  } catch {
    // Keep defaults if storage unavailable
  } finally {
    hydrated = true;
  }
}

export function kvGet(key: string): string | null {
  return memoryCache.get(key) ?? null;
}

export function kvSet(key: string, value: string | null): void {
  if (value === null || value === '') {
    memoryCache.delete(key);
    AsyncStorage.removeItem(key).catch(() => {});
  } else {
    memoryCache.set(key, value);
    AsyncStorage.setItem(key, value).catch(() => {});
  }
}

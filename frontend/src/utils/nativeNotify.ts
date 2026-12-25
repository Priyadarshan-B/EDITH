import {AppState, NativeModules, PermissionsAndroid, Platform} from 'react-native';

const {EdithNotify} = NativeModules;

function shorten(text: string, max: number): string {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trim()}…`;
}

export async function hasNotificationPermission(): Promise<boolean> {
  if (Platform.OS === 'android') {
    if (Number(Platform.Version) < 33) {
      return true;
    }
    try {
      return await PermissionsAndroid.check(
        PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
      );
    } catch {
      return false;
    }
  }
  if (Platform.OS === 'web') {
    const N = (globalThis as any).Notification;
    return Boolean(N && N.permission === 'granted');
  }
  return false;
}

export async function requestNotificationPermission(): Promise<boolean> {
  if (Platform.OS === 'android') {
    if (Number(Platform.Version) < 33) {
      return true;
    }
    try {
      // No native rationale dialog object — caller uses in-app PermissionPromptModal
      const res = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
      );
      return res === PermissionsAndroid.RESULTS.GRANTED;
    } catch {
      return false;
    }
  }
  if (Platform.OS === 'web') {
    const N = (globalThis as any).Notification;
    if (!N || N.permission === 'denied') {
      return false;
    }
    if (N.permission === 'granted') {
      return true;
    }
    try {
      return (await N.requestPermission()) === 'granted';
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Fires a short OS notification only when the app is backgrounded.
 * While active/open, EDITH renders the in-app NotificationToasts component popup instead.
 */
export function showNativeNotification(
  title: string,
  body?: string | null,
  level: string = 'info',
): void {
  if (AppState.currentState === 'active') {
    return;
  }
  const shortTitle = shorten(title || 'EDITH', 48);
  const shortBody = shorten(body || '', 120);
  if (Platform.OS === 'android' && EdithNotify?.showNotification) {
    EdithNotify.showNotification(shortTitle, shortBody, level).catch(() => {});
    return;
  }
  if (Platform.OS === 'web') {
    const N = (globalThis as any).Notification;
    if (N && N.permission === 'granted') {
      try {
        new N(shortTitle, {body: shortBody, icon: '/favicon.png'});
      } catch {}
    }
  }
}

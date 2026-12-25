import {
  NativeEventEmitter,
  NativeModules,
  PermissionsAndroid,
  Platform,
} from 'react-native';
import {getApiBase, getAuthToken} from '../api/config';

const {EdithVoice} = NativeModules;
const emitter = EdithVoice ? new NativeEventEmitter(EdithVoice) : null;

export type SttEngineMode = 'whisper' | 'device';

export interface VoiceListeners {
  onStart?: () => void;
  onRms?: (level: number) => void;
  onPartial?: (text: string) => void;
  onResult?: (text: string) => void;
  onWakeTranscript?: (text: string) => void;
  onEnd?: () => void;
  onError?: (message: string) => void;
  onSpeakStart?: () => void;
  onSpeakDone?: () => void;
}

const webListeners = new Set<VoiceListeners>();
let webAudioEl: any = null;
let webRecognition: any = null;

export function normalizeEdithTranscript(raw: string): string {
  let text = (raw || '').trim();
  if (!text) return '';
  text = text.replace(
    /\b(hey|hi|hello|ok|okay|yo|dear)\s+(idiot|idiots|edeth|eddie|edit|eddy|a death|eat it|e death)\b/gi,
    '$1 EDITH',
  );
  text = text.replace(
    /\b(e\.?\s*d\.?\s*i\.?\s*t\.?\s*h\.?|edeth|edith)\b/gi,
    'EDITH',
  );
  text = text.replace(
    /\b(bulba\s*saur(us|s)?|bulba\s*sore|bulb\s*a\s*sore|bulba\s*soar|bulbasar|bulbasor|bulbosaur|bulba\s*sour|bulbasaw)\b/gi,
    'Bulbasaur',
  );
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * True when a transcript starts with a wake phrase ("Hey EDITH", "Hi Bulbasaur", ...).
 * The backend strips the phrase itself, so the full text can be sent to chat as is.
 */
export function startsWithWakePhrase(raw: string): boolean {
  const t = normalizeEdithTranscript(raw).toLowerCase();
  return /^(um |uh |so |oh )?((hey|hi|hello|ok|okay|yo)[,!.]?\s+)?(edith|bulbasaur)\b/.test(t);
}

export async function ensureMicPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const granted = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
  );
  return granted === PermissionsAndroid.RESULTS.GRANTED;
}

export function subscribeVoiceEvents(listeners: VoiceListeners): () => void {
  if (Platform.OS === 'web') {
    webListeners.add(listeners);
    return () => webListeners.delete(listeners);
  }
  if (!emitter) return () => {};
  const subs = [
    emitter.addListener('onVoiceStart', () => listeners.onStart?.()),
    emitter.addListener('onVoiceRms', e => listeners.onRms?.(e?.level ?? 0)),
    emitter.addListener('onVoicePartial', e => {
      if (e?.text) listeners.onPartial?.(normalizeEdithTranscript(e.text));
    }),
    emitter.addListener('onVoiceResult', e => {
      if (e?.text) listeners.onResult?.(normalizeEdithTranscript(e.text));
    }),
    emitter.addListener('onWakeTranscript', e => {
      if (e?.text) listeners.onWakeTranscript?.(normalizeEdithTranscript(e.text));
    }),
    emitter.addListener('onVoiceEnd', () => listeners.onEnd?.()),
    emitter.addListener('onVoiceError', e =>
      listeners.onError?.(e?.message || 'Speech error'),
    ),
    emitter.addListener('onSpeakStart', () => listeners.onSpeakStart?.()),
    emitter.addListener('onSpeakDone', () => listeners.onSpeakDone?.()),
  ];
  return () => subs.forEach(s => s.remove());
}

export async function startContinuousWakeListening(
  isConnected = true,
): Promise<boolean> {
  if (Platform.OS !== 'android' || !EdithVoice?.startContinuousWakeListening || !isConnected) {
    return false;
  }
  const url = `${getApiBase()}/api/v1/voice/transcribe`;
  return Boolean(await EdithVoice.startContinuousWakeListening(url, getAuthToken()));
}

export async function stopContinuousWakeListening(): Promise<void> {
  if (Platform.OS !== 'android' || !EdithVoice?.stopContinuousWakeListening) {
    return;
  }
  await EdithVoice.stopContinuousWakeListening().catch(() => {});
}

export async function startPhoneListening(
  mode: SttEngineMode = 'whisper',
  isConnected = true,
  locale = 'en-US',
): Promise<boolean> {
  if (Platform.OS === 'web') {
    const g = globalThis as any;
    const SpeechRec = g.SpeechRecognition || g.webkitSpeechRecognition;
    if (!SpeechRec) {
      throw new Error('Speech recognition unavailable in this browser window');
    }
    webRecognition = new SpeechRec();
    webRecognition.lang = locale;
    webRecognition.interimResults = true;
    webRecognition.onstart = () => webListeners.forEach(l => l.onStart?.());
    webRecognition.onresult = (ev: any) => {
      const res = ev.results?.[ev.results.length - 1];
      const txt = normalizeEdithTranscript(res?.[0]?.transcript || '');
      if (res?.isFinal && txt) {
        webListeners.forEach(l => l.onResult?.(txt));
      } else if (txt) {
        webListeners.forEach(l => l.onPartial?.(txt));
      }
    };
    webRecognition.onerror = (ev: any) => {
      webListeners.forEach(l => l.onError?.(ev?.error || 'Speech error'));
    };
    webRecognition.onend = () => {
      webListeners.forEach(l => l.onEnd?.());
    };
    webRecognition.start();
    return true;
  }

  if (!EdithVoice) return false;
  const ok = await ensureMicPermission();
  if (!ok) throw new Error('Microphone permission denied');

  if (mode === 'whisper' && isConnected && EdithVoice.startWhisperListening) {
    const uploadUrl = `${getApiBase()}/api/v1/voice/transcribe`;
    const token = getAuthToken();
    return EdithVoice.startWhisperListening(uploadUrl, token);
  }
  return EdithVoice.startListening(locale);
}

export async function stopPhoneListening(): Promise<void> {
  if (Platform.OS === 'web') {
    try {
      webRecognition?.stop();
    } catch {}
    return;
  }
  if (!EdithVoice) return;
  try {
    await EdithVoice.stopListening();
  } catch {}
}

export function speakSpokenResponse(
  spokenText: string,
  voicePack: string,
  rate: number,
  engine: 'device' | 'neural' = 'device',
): void {
  const clean = spokenText.trim();
  if (!clean) return;

  if (engine === 'device') {
    if (Platform.OS === 'web') {
      const g = globalThis as any;
      stopSpeaking();
      try {
        if (g.speechSynthesis && g.SpeechSynthesisUtterance) {
          const u = new g.SpeechSynthesisUtterance(clean);
          u.rate = rate;
          u.onstart = () => webListeners.forEach(l => l.onSpeakStart?.());
          u.onend = () => webListeners.forEach(l => l.onSpeakDone?.());
          g.speechSynthesis.speak(u);
          return;
        }
      } catch {}
      webListeners.forEach(l => l.onSpeakDone?.());
      return;
    }
    if (!EdithVoice) return;
    if (EdithVoice.speakText) {
      EdithVoice.speakText(clean, rate);
      return;
    }
  }

  const base = getApiBase();
  const token = getAuthToken();
  const url = `${base}/api/v1/voice/synthesize?text=${encodeURIComponent(
    clean.slice(0, 1200),
  )}&voice=${encodeURIComponent(voicePack)}&rate=${encodeURIComponent(
    String(rate),
  )}`;

  if (Platform.OS === 'web') {
    const g = globalThis as any;
    stopSpeaking();
    try {
      if (g.Audio) {
        const audio = new g.Audio(url);
        webAudioEl = audio;
        audio.onplay = () => webListeners.forEach(l => l.onSpeakStart?.());
        audio.onended = () => {
          webAudioEl = null;
          webListeners.forEach(l => l.onSpeakDone?.());
        };
        audio.onerror = () => {
          webAudioEl = null;
          if (g.speechSynthesis && g.SpeechSynthesisUtterance) {
            const u = new g.SpeechSynthesisUtterance(clean);
            u.rate = rate;
            u.onstart = () => webListeners.forEach(l => l.onSpeakStart?.());
            u.onend = () => webListeners.forEach(l => l.onSpeakDone?.());
            g.speechSynthesis.speak(u);
          } else {
            webListeners.forEach(l => l.onSpeakDone?.());
          }
        };
        audio.play().catch(() => {});
        return;
      }
    } catch {}
    return;
  }

  if (!EdithVoice) return;
  EdithVoice.speakUrl(url, clean, rate, token);
}

export function stopSpeaking(): void {
  if (Platform.OS === 'web') {
    const g = globalThis as any;
    try {
      webAudioEl?.pause();
      webAudioEl = null;
    } catch {}
    try {
      g.speechSynthesis?.cancel();
    } catch {}
    webListeners.forEach(l => l.onSpeakDone?.());
    return;
  }
  if (!EdithVoice) return;
  try {
    EdithVoice.stopSpeaking();
  } catch {}
}

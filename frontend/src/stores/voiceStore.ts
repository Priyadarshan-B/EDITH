import {create} from 'zustand';
import {VoiceState} from '../types';
import {api} from '../api/client';
import {kvGet, kvSet} from '../storage/kv';

interface VoiceStoreState {
  state: VoiceState;
  wakeWordEnabled: boolean;
  ttsEnabled: boolean;
  audioLevel: number;
  lastTranscript: string;
  voicePack: string;
  voiceRate: number;
  setState: (state: VoiceState) => void;
  setWakeWordEnabled: (enabled: boolean) => void;
  setTtsEnabled: (enabled: boolean) => void;
  setAudioLevel: (level: number) => void;
  setLastTranscript: (text: string) => void;
  setVoicePack: (voicePack: string) => void;
  setVoiceRate: (voiceRate: number) => void;
  hydratePreferences: () => void;
  syncFromBackend: () => Promise<void>;
}

const DEFAULT_VOICE_PACK = 'en-AU-NatashaNeural';

export const useVoiceStore = create<VoiceStoreState>(set => ({
  state: 'idle',
  wakeWordEnabled: true,
  ttsEnabled: true,
  audioLevel: 0,
  lastTranscript: '',
  voicePack: DEFAULT_VOICE_PACK,
  voiceRate: 1.0,
  setState: state => set({state}),
  setWakeWordEnabled: wakeWordEnabled => set({wakeWordEnabled}),
  setTtsEnabled: ttsEnabled => {
    kvSet('edith_tts_enabled', String(ttsEnabled));
    set({ttsEnabled});
  },
  setAudioLevel: audioLevel => set({audioLevel}),
  setLastTranscript: lastTranscript => set({lastTranscript}),
  setVoicePack: voicePack => {
    kvSet('edith_voice_pack', voicePack);
    set({voicePack});
  },
  setVoiceRate: voiceRate => {
    kvSet('edith_voice_rate', String(voiceRate));
    set({voiceRate});
  },
  hydratePreferences: () => {
    const savedPack = kvGet('edith_voice_pack');
    const savedRate = parseFloat(kvGet('edith_voice_rate') || '1.0');
    const savedTts = kvGet('edith_tts_enabled');
    set({
      voicePack: savedPack || DEFAULT_VOICE_PACK,
      voiceRate: Number.isFinite(savedRate) ? savedRate : 1.0,
      ttsEnabled: savedTts === null ? true : savedTts === 'true',
    });
  },
  syncFromBackend: async () => {
    try {
      const res = await api.getVoicePacks();
      if (res.active_voice) {
        kvSet('edith_voice_pack', res.active_voice);
        set({voicePack: res.active_voice});
      }
      if (typeof res.rate === 'number' && Number.isFinite(res.rate)) {
        kvSet('edith_voice_rate', String(res.rate));
        set({voiceRate: res.rate});
      }
    } catch {
      // Backend might not be ready yet; keep saved preference
    }
  },
}));

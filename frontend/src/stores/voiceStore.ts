import {create} from 'zustand';
import {LocalSttModel, SttProvider, TtsEngine, VoiceState} from '../types';
import {api} from '../api/client';
import {kvGet, kvSet} from '../storage/kv';

interface VoiceStoreState {
  state: VoiceState;
  wakeWordEnabled: boolean;
  manualMicActive: boolean;
  ttsEnabled: boolean;
  ttsEngine: TtsEngine;
  sttProvider: SttProvider;
  localSttModel: LocalSttModel;
  audioLevel: number;
  lastTranscript: string;
  voicePack: string;
  voiceRate: number;
  setState: (state: VoiceState) => void;
  setWakeWordEnabled: (enabled: boolean) => void;
  setManualMicActive: (active: boolean) => void;
  setTtsEnabled: (enabled: boolean) => void;
  setTtsEngine: (engine: TtsEngine) => void;
  setSttProvider: (provider: SttProvider) => void;
  setLocalSttModel: (model: LocalSttModel) => void;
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
  manualMicActive: false,
  ttsEnabled: true,
  ttsEngine: 'device',
  sttProvider: 'auto',
  localSttModel: 'base.en',
  audioLevel: 0,
  lastTranscript: '',
  voicePack: DEFAULT_VOICE_PACK,
  voiceRate: 1.0,
  setState: state => set({state}),
  setWakeWordEnabled: wakeWordEnabled => {
    kvSet('edith_wake_word_enabled', String(wakeWordEnabled));
    set({wakeWordEnabled});
  },
  setManualMicActive: manualMicActive => set({manualMicActive}),
  setTtsEnabled: ttsEnabled => {
    kvSet('edith_tts_enabled', String(ttsEnabled));
    set({ttsEnabled});
  },
  setTtsEngine: ttsEngine => {
    kvSet('edith_tts_engine', ttsEngine);
    set({ttsEngine});
  },
  setSttProvider: sttProvider => {
    kvSet('edith_stt_provider', sttProvider);
    set({sttProvider});
  },
  setLocalSttModel: localSttModel => {
    kvSet('edith_local_stt_model', localSttModel);
    set({localSttModel});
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
    const savedWake = kvGet('edith_wake_word_enabled');
    const savedEngine = kvGet('edith_tts_engine');
    const savedStt = kvGet('edith_stt_provider');
    const savedLocalModel = kvGet('edith_local_stt_model');
    set({
      voicePack: savedPack || DEFAULT_VOICE_PACK,
      voiceRate: Number.isFinite(savedRate) ? savedRate : 1.0,
      ttsEnabled: savedTts === null ? true : savedTts === 'true',
      wakeWordEnabled: savedWake === null ? true : savedWake === 'true',
      ttsEngine: savedEngine === 'neural' ? 'neural' : 'device',
      sttProvider:
        savedStt === 'groq' || savedStt === 'local' ? savedStt : 'auto',
      localSttModel:
        savedLocalModel === 'tiny.en' || savedLocalModel === 'small.en'
          ? savedLocalModel
          : 'base.en',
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
      if (res.tts_engine === 'device' || res.tts_engine === 'neural') {
        kvSet('edith_tts_engine', res.tts_engine);
        set({ttsEngine: res.tts_engine});
      }
      if (
        res.stt_provider === 'auto' ||
        res.stt_provider === 'groq' ||
        res.stt_provider === 'local'
      ) {
        kvSet('edith_stt_provider', res.stt_provider);
        set({sttProvider: res.stt_provider});
      }
      if (
        res.local_stt_model === 'tiny.en' ||
        res.local_stt_model === 'base.en' ||
        res.local_stt_model === 'small.en'
      ) {
        kvSet('edith_local_stt_model', res.local_stt_model);
        set({localSttModel: res.local_stt_model});
      }
    } catch {
      // Backend might not be ready yet; keep saved preference
    }
  },
}));

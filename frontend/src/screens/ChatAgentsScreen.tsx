import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {FlashList} from '@shopify/flash-list';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
  AudioLines,
  Cloud,
  Cpu,
  HardDrive,
  Sparkles,
  MessageSquare,
  Mic,
  MicOff,
  Plus,
  Send,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react-native';
import {Colors, Radii, Typography} from '../theme/tokens';
import {useResponsiveLayout} from '../theme/styles';
import {api} from '../api/client';
import {wsClient} from '../api/ws';
import {queryKeys} from '../api/queryClient';
import {useChatStore} from '../stores/chatStore';
import {useVoiceStore} from '../stores/voiceStore';
import {useSystemStore} from '../stores/systemStore';
import {ChatMessage, RouteInfo, RoutingMode} from '../types';
import {ParticleOrb} from '../components/ui/ParticleOrb';
import {LiveWaveform} from '../components/ui/LiveWaveform';
import {GlassCard} from '../components/ui/GlassCard';
import {MarkdownText} from '../components/ui/MarkdownText';
import {
  speakSpokenResponse,
  startPhoneListening,
  stopPhoneListening,
  stopSpeaking,
  SttEngineMode,
  subscribeVoiceEvents,
} from '../utils/voiceBridge';

interface ChatAgentsScreenProps {
  onOpenServerSettings?: () => void;
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatMessageDateTime(ts?: number): string {
  if (!ts || !Number.isFinite(ts)) {
    return '';
  }
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) {
    return '';
  }
  const day = String(d.getDate()).padStart(2, '0');
  const mon = MONTHS_SHORT[d.getMonth()];
  const year = d.getFullYear();
  let hours = d.getHours();
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  const mins = String(d.getMinutes()).padStart(2, '0');
  return `${day} ${mon} ${year} · ${hours}:${mins} ${ampm}`;
}

export const ChatAgentsScreen: React.FC<ChatAgentsScreenProps> = ({
  onOpenServerSettings,
}) => {
  const {isMobile} = useResponsiveLayout();
  const qc = useQueryClient();
  const [input, setInput] = useState('');
  const [partialSpeech, setPartialSpeech] = useState('');
  const [showSidebar, setShowSidebar] = useState(!isMobile);
  const [showModels, setShowModels] = useState(false);
  const [showVoicePacks, setShowVoicePacks] = useState(false);
  const [handsFree, setHandsFree] = useState(false);
  const [sttMode, setSttMode] = useState<SttEngineMode>('whisper');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [offlineDismissed, setOfflineDismissed] = useState(false);

  const abortRef = useRef<(() => void) | null>(null);
  const listRef = useRef<FlashList<ChatMessage>>(null);
  const handsFreeRef = useRef(handsFree);
  handsFreeRef.current = handsFree;

  const isConnected = useSystemStore(s => s.isConnected);
  const routingMode = useSystemStore(s => s.routingMode);
  const internet = useSystemStore(s => s.internet);
  const localEngine = useSystemStore(s => s.localEngine);
  const setRouting = useSystemStore(s => s.setRouting);
  const setLastAssistantRoute = useChatStore(s => s.setLastAssistantRoute);
  const messages = useChatStore(s => s.messages);
  const activeConversationId = useChatStore(s => s.activeConversationId);
  const isStreaming = useChatStore(s => s.isStreaming);
  const statusText = useChatStore(s => s.statusText);
  const activeModel = useChatStore(s => s.activeModel);
  const setActiveConversationId = useChatStore(s => s.setActiveConversationId);
  const setMessages = useChatStore(s => s.setMessages);
  const addMessage = useChatStore(s => s.addMessage);
  const appendStreamToken = useChatStore(s => s.appendStreamToken);
  const finishStreaming = useChatStore(s => s.finishStreaming);
  const setActiveModel = useChatStore(s => s.setActiveModel);
  const clearMessages = useChatStore(s => s.clearMessages);

  const voiceState = useVoiceStore(s => s.state);
  const wakeWordEnabled = useVoiceStore(s => s.wakeWordEnabled);
  const ttsEnabled = useVoiceStore(s => s.ttsEnabled);
  const ttsEngine = useVoiceStore(s => s.ttsEngine);
  const sttProvider = useVoiceStore(s => s.sttProvider);
  const localSttModel = useVoiceStore(s => s.localSttModel);
  const voicePack = useVoiceStore(s => s.voicePack);
  const voiceRate = useVoiceStore(s => s.voiceRate);
  const setVoiceState = useVoiceStore(s => s.setState);
  const setAudioLevel = useVoiceStore(s => s.setAudioLevel);
  const setWakeWordEnabled = useVoiceStore(s => s.setWakeWordEnabled);
  const setTtsEnabled = useVoiceStore(s => s.setTtsEnabled);
  const setTtsEngine = useVoiceStore(s => s.setTtsEngine);
  const setSttProvider = useVoiceStore(s => s.setSttProvider);
  const setLocalSttModel = useVoiceStore(s => s.setLocalSttModel);
  const setVoicePack = useVoiceStore(s => s.setVoicePack);
  const setVoiceRate = useVoiceStore(s => s.setVoiceRate);

  const {data: conversations = []} = useQuery({
    queryKey: queryKeys.conversations,
    queryFn: () => api.getConversations(30, 0),
    enabled: isConnected,
  });

  const {data: modelsData} = useQuery({
    queryKey: queryKeys.models,
    queryFn: () => api.getModels(),
    enabled: isConnected,
  });

  const {data: voicePacksData} = useQuery({
    queryKey: ['voice-packs'],
    queryFn: () => api.getVoicePacks(),
    enabled: isConnected,
  });

  useEffect(() => {
    if (modelsData?.active_model) {
      setActiveModel(modelsData.active_model);
    }
  }, [modelsData?.active_model, setActiveModel]);

  const speakOutLoud = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      const vs = useVoiceStore.getState();
      if (Platform.OS === 'android' || Platform.OS === 'web') {
        speakSpokenResponse(clean, vs.voicePack, vs.voiceRate, vs.ttsEngine);
      } else {
        wsClient.send('SYNTHESIZE_AND_PLAY', {text: clean});
      }
    },
    [],
  );

  const sendMessageText = useCallback(
    (rawText: string, fromVoice = false) => {
      const text = rawText.trim();
      if (!text || useChatStore.getState().isStreaming) return;

      const currentMsgs = useChatStore.getState().messages;
      const convIdNow = useChatStore.getState().activeConversationId;
      const modelNow = useChatStore.getState().activeModel;

      const historyPayload = [
        ...currentMsgs.map(m => ({role: m.role, content: m.content})),
        {role: 'user', content: text},
      ];

      stopSpeaking();
      addMessage({role: 'user', content: text});
      addMessage({
        role: 'assistant',
        content: '',
        modelUsed: modelNow,
        isStreaming: true,
      });

      abortRef.current = api.streamChat(
        historyPayload,
        convIdNow,
        convId => {
          if (convId && !useChatStore.getState().activeConversationId) {
            setActiveConversationId(convId);
          }
        },
        token => appendStreamToken(token),
        (convId, spokenText) => {
          finishStreaming();
          abortRef.current = null;
          if (convId) {
            setActiveConversationId(convId);
            qc.invalidateQueries({queryKey: queryKeys.conversations});
            qc.invalidateQueries({queryKey: queryKeys.dashboard('today')});
          }

          // Dual-response handling: speak the clean spoken_text while chat shows full text
          const latestMsgs = useChatStore.getState().messages;
          const lastAssistant = latestMsgs[latestMsgs.length - 1];
          const textToSpeak =
            spokenText?.trim() || lastAssistant?.content?.slice(0, 280) || '';
          if (useVoiceStore.getState().ttsEnabled && textToSpeak) {
            speakOutLoud(textToSpeak);
          }
        },
        err => {
          // Gentle notice instead of a raw error code.
          const msgs = useChatStore.getState().messages;
          const last = msgs[msgs.length - 1];
          appendStreamToken(last?.content ? `\n\n${err}` : err);
          finishStreaming();
          abortRef.current = null;
        },
        route => {
          setLastAssistantRoute(route);
          useSystemStore.getState().setLastRoute(route);
        },
        ev => {
          if (ev.type === 'status' && ev.text) {
            useChatStore.getState().setStatusText(ev.text);
            // Spoken requests get a short spoken cue, but only if the answer is slow to start.
            if (fromVoice && ev.speak && useVoiceStore.getState().ttsEnabled) {
              const cue = String(ev.text).replace(/…/g, '.');
              setTimeout(() => {
                if (useChatStore.getState().statusText === ev.text) speakOutLoud(cue);
              }, 1200);
            }
          } else if (ev.type === 'life') {
            qc.invalidateQueries({queryKey: ['life']});
          }
        },
        fromVoice ? 'voice' : 'chat',
      );
    },
    [
      setLastAssistantRoute,
      addMessage,
      appendStreamToken,
      finishStreaming,
      qc,
      setActiveConversationId,
      speakOutLoud,
    ],
  );

  // Subscribe to native Android STT / TTS events
  useEffect(() => {
    const unsub = subscribeVoiceEvents({
      onStart: () => {
        setVoiceError(null);
        setVoiceState('listening');
      },
      onRms: lvl => setAudioLevel(lvl),
      onPartial: txt => setPartialSpeech(txt),
      onResult: txt => {
        useVoiceStore.getState().setManualMicActive(false);
        setPartialSpeech('');
        setAudioLevel(0);
        setVoiceState('processing');
        sendMessageText(txt, true);
      },
      onEnd: () => {
        useVoiceStore.getState().setManualMicActive(false);
        setAudioLevel(0);
        if (useVoiceStore.getState().state === 'listening') {
          setVoiceState('idle');
        }
      },
      onError: msg => {
        useVoiceStore.getState().setManualMicActive(false);
        setPartialSpeech('');
        setAudioLevel(0);
        setVoiceState('idle');
        if (!msg.toLowerCase().includes('no speech')) {
          setVoiceError(msg);
        }
      },
      onSpeakStart: () => setVoiceState('speaking'),
      onSpeakDone: () => {
        setAudioLevel(0);
        setVoiceState('idle');
        if (handsFreeRef.current && Platform.OS === 'android') {
          setTimeout(() => {
            if (handsFreeRef.current) {
              startPhoneListening(sttMode, useSystemStore.getState().isConnected).catch(
                () => {},
              );
            }
          }, 350);
        }
      },
    });
    return unsub;
  }, [sendMessageText, setAudioLevel, setVoiceState, sttMode]);

  const loadConversation = async (convId: string) => {
    setActiveConversationId(convId);
    if (isMobile) setShowSidebar(false);
    try {
      const history = await qc.fetchQuery({
        queryKey: queryKeys.messages(convId),
        queryFn: () => api.getConversationMessages(convId),
      });
      setMessages(
        history.map(m => ({
          id: m.id,
          role: m.role,
          content: m.content,
          modelUsed: m.model_used,
          timestamp: new Date(m.created_at).getTime(),
        })),
      );
    } catch {}
  };

  const handleDeleteConversation = async (convId: string) => {
    try {
      await api.deleteConversation(convId);
      if (activeConversationId === convId) {
        clearMessages();
      }
      qc.invalidateQueries({queryKey: queryKeys.conversations});
    } catch {}
  };

  const handleSend = () => {
    const text = input.trim();
    if (!text || isStreaming) return;
    setInput('');
    sendMessageText(text);
  };

  const handleStopStream = () => {
    abortRef.current?.();
    abortRef.current = null;
    finishStreaming();
  };

  const handleMicPress = async () => {
    setVoiceError(null);
    if (Platform.OS === 'android' || Platform.OS === 'web') {
      if (voiceState === 'listening') {
        useVoiceStore.getState().setManualMicActive(false);
        await stopPhoneListening();
        setVoiceState('idle');
      } else {
        stopSpeaking();
        useVoiceStore.getState().setManualMicActive(true);
        try {
          await startPhoneListening(sttMode, isConnected, 'en-US');
        } catch (err: any) {
          useVoiceStore.getState().setManualMicActive(false);
          setVoiceError(err?.message || 'Microphone unavailable');
        }
      }
    } else {
      const next = !wakeWordEnabled;
      setWakeWordEnabled(next);
      wsClient.send('SET_WAKE_WORD_ENABLED', {enabled: next});
    }
  };

  const [manualModel, setManualModel] = useState<boolean>(false);
  useEffect(() => {
    if (typeof modelsData?.manual_override === 'boolean') {
      setManualModel(modelsData.manual_override);
    }
    if (modelsData?.routing_mode) {
      setRouting({
        routingMode: modelsData.routing_mode,
        internet: modelsData.internet ?? true,
        localEngine: modelsData.local_engine ?? true,
      });
    }
  }, [modelsData, setRouting]);

  const handleSetRouting = async (mode: RoutingMode) => {
    setRouting({routingMode: mode});
    setManualModel(false);
    setShowModels(false);
    try {
      const r = await api.setRouting(mode);
      setRouting({
        routingMode: r.mode,
        internet: r.internet,
        localEngine: r.local_engine,
        localModel: r.local_model,
      });
      qc.invalidateQueries({queryKey: queryKeys.models});
    } catch {}
  };

  const handleSwitchModel = async (name: string, provider?: string) => {
    setManualModel(true);
    setShowModels(false);
    setActiveModel(name);
    try {
      await api.switchModel(name, provider);
      qc.invalidateQueries({queryKey: queryKeys.models});
    } catch {}
  };

  const handleSelectVoicePack = async (packId: string) => {
    setShowVoicePacks(false);
    setVoicePack(packId);
    try {
      await api.updateVoiceSettings(packId, voiceRate);
    } catch {}
  };

  const handleSelectVoiceRate = async (nextRate: number) => {
    setVoiceRate(nextRate);
    try {
      await api.updateVoiceSettings(voicePack, nextRate);
    } catch {}
  };

  const handleSelectTtsEngine = async (nextEngine: 'device' | 'neural') => {
    setTtsEngine(nextEngine);
    try {
      await api.updateVoiceSettings(voicePack, voiceRate, {tts_engine: nextEngine});
    } catch {}
  };

  const handleSelectSttProvider = async (nextProvider: 'auto' | 'groq' | 'local') => {
    setSttProvider(nextProvider);
    try {
      await api.updateVoiceSettings(voicePack, voiceRate, {stt_provider: nextProvider});
    } catch {}
  };

  const handleSelectLocalSttModel = async (
    nextModel: 'tiny.en' | 'base.en' | 'small.en',
  ) => {
    setLocalSttModel(nextModel);
    try {
      await api.updateVoiceSettings(voicePack, voiceRate, {local_stt_model: nextModel});
    } catch {}
  };

  const allModels = [
    ...(modelsData?.suggested_local_models || []),
    ...(modelsData?.cloud_models || []),
  ];

  // Offline / Online routing control: Auto picks the best engine per message.
  const routingSegment = (
            <View style={[styles.segment, isMobile && styles.segmentMobile]} accessibilityRole="radiogroup">
              {(
                [
                  {mode: 'auto', label: 'Auto', Icon: Sparkles, color: Colors.teal},
                  {mode: 'offline', label: 'Offline', Icon: HardDrive, color: Colors.teal},
                  {mode: 'online', label: 'Online', Icon: Cloud, color: Colors.sky},
                ] as const
              ).map(opt => {
                const selected = !manualModel && routingMode === opt.mode;
                const disabled =
                  (opt.mode === 'online' && !internet) ||
                  (opt.mode === 'offline' && !localEngine);
                return (
                  <Pressable
                    key={opt.mode}
                    accessibilityRole="radio"
                    accessibilityState={{selected, disabled}}
                    onPress={() => handleSetRouting(opt.mode)}
                    style={[
                      styles.segmentBtn,
                      isMobile && styles.segmentBtnMobile,
                      selected && {backgroundColor: opt.color + '22', borderColor: opt.color + '88'},
                      disabled && {opacity: 0.45},
                    ]}>
                    <opt.Icon size={12} color={selected ? opt.color : Colors.textMuted} />
                    <Text style={[styles.segmentText, selected && {color: opt.color}]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
  );

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={54}>
      {/* Dimmed backdrop so the mobile drawer reads as an overlay and closes on outside tap */}
      {showSidebar && isMobile && (
        <Pressable
          accessibilityLabel="Close conversations"
          onPress={() => setShowSidebar(false)}
          style={styles.drawerBackdrop}
        />
      )}

      {/* Conversations Sidebar */}
      {showSidebar && (
        <View style={[styles.sidebar, isMobile && styles.sidebarMobile]}>
          <View style={styles.sidebarHeader}>
            <Text style={Typography.label}>CONVERSATIONS</Text>
            <View style={styles.sidebarHeaderBtns}>
              <Pressable
                onPress={() => {
                  clearMessages();
                  if (isMobile) setShowSidebar(false);
                }}
                style={styles.newChatBtn}>
                <Plus size={13} color={Colors.teal} />
                <Text style={styles.newChatText}>New</Text>
              </Pressable>
              {isMobile && (
                <Pressable
                  onPress={() => setShowSidebar(false)}
                  style={styles.closeDrawerBtn}>
                  <Text style={styles.closeDrawerText}>Done</Text>
                </Pressable>
              )}
            </View>
          </View>

          <FlashList
            data={conversations}
            estimatedItemSize={54}
            keyExtractor={item => item.id}
            renderItem={({item}) => {
              const active = item.id === activeConversationId;
              return (
                <Pressable
                  onPress={() => loadConversation(item.id)}
                  style={[styles.convItem, active && styles.convItemActive]}>
                  <View style={styles.convTextCol}>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.convTitle,
                        active && {color: Colors.teal},
                      ]}>
                      {item.title}
                    </Text>
                    <Text style={styles.convMeta}>
                      {item.message_count} messages
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => handleDeleteConversation(item.id)}
                    style={styles.delIcon}>
                    <Trash2 size={13} color={Colors.textMuted} />
                  </Pressable>
                </Pressable>
              );
            }}
          />
        </View>
      )}

      {/* Main Chat + Voice Core */}
      <View style={styles.chatArea}>
        {/* Top Controls Strip */}
        <View style={styles.chatToolbar}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.toolbarScroll}>
            <Pressable
              onPress={() => setShowSidebar(s => !s)}
              style={styles.pillBtn}>
              <MessageSquare size={13} color={Colors.teal} />
              <Text style={styles.pillText}>
                {showSidebar ? 'Hide' : 'Chats'}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                setShowModels(m => !m);
                setShowVoicePacks(false);
              }}
              style={styles.pillBtn}>
              <Cpu size={13} color={Colors.cyan} />
              <Text numberOfLines={1} style={styles.pillText}>
                {manualModel ? activeModel : 'Smart model'}
              </Text>
            </Pressable>

            {!isMobile && routingSegment}

            <Pressable
              onPress={() => {
                setShowVoicePacks(v => !v);
                setShowModels(false);
              }}
              style={[styles.pillBtn, showVoicePacks && styles.pillBtnActive]}>
              <AudioLines size={13} color={Colors.teal} />
              <Text style={styles.pillText}>
                {sttMode === 'whisper' ? 'Whisper STT' : 'Device STT'}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setHandsFree(h => !h)}
              style={[styles.pillBtn, handsFree && styles.pillBtnActive]}>
              <Text
                style={[
                  styles.pillText,
                  handsFree && {color: Colors.teal, fontWeight: '700'},
                ]}>
                {handsFree ? 'Hands-Free ON' : 'Hands-Free'}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => {
                if (ttsEnabled) stopSpeaking();
                setTtsEnabled(!ttsEnabled);
              }}
              style={styles.iconPill}>
              {ttsEnabled ? (
                <Volume2 size={14} color={Colors.teal} />
              ) : (
                <VolumeX size={14} color={Colors.textMuted} />
              )}
            </Pressable>
          </ScrollView>
        </View>
        {isMobile && <View style={styles.segmentRow}>{routingSegment}</View>}

        {/* Offline Banner (dismissible) */}
        {!isConnected && !offlineDismissed && (
          <View style={styles.offlineBanner}>
            <Pressable
              onPress={onOpenServerSettings}
              style={{flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8}}>
              <WifiOff size={14} color={Colors.red} />
              <Text style={styles.offlineText}>
                Backend offline — tap to configure Server IP
              </Text>
            </Pressable>
            <Pressable onPress={() => setOfflineDismissed(true)} style={{padding: 4}}>
              <Text style={{color: Colors.red, fontSize: 12, fontWeight: '700'}}>✕</Text>
            </Pressable>
          </View>
        )}

        {/* Inline Model Picker */}
        {showModels && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.modelStrip}
            contentContainerStyle={styles.modelStripContent}>
            <Pressable
              onPress={() => handleSetRouting(routingMode)}
              style={[styles.modelChip, !manualModel && styles.modelChipSelected]}>
              <Text style={[styles.modelChipText, !manualModel && {color: Colors.teal}]}>
                Smart (best per message)
              </Text>
            </Pressable>
            {allModels.map(m => {
              const selected = manualModel && m.name === activeModel;
              return (
                <Pressable
                  key={`${m.provider || 'local'}-${m.name}`}
                  onPress={() => handleSwitchModel(m.name, m.provider)}
                  style={[
                    styles.modelChip,
                    selected && styles.modelChipSelected,
                  ]}>
                  <Text
                    style={[
                      styles.modelChipText,
                      selected && {color: Colors.teal},
                    ]}>
                    {m.name}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        {/* Inline Voice Engine, Speed & Pack Picker */}
        {showVoicePacks && (
          <View style={styles.voiceDrawer}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.modelStripContent}>
              <Pressable
                onPress={() => handleSelectTtsEngine('device')}
                style={[
                  styles.modelChip,
                  ttsEngine === 'device' && styles.modelChipSelected,
                ]}>
                <Text
                  style={[
                    styles.modelChipText,
                    ttsEngine === 'device' && {color: Colors.teal},
                  ]}>
                  TTS: Fast Device
                </Text>
              </Pressable>
              <Pressable
                onPress={() => handleSelectTtsEngine('neural')}
                style={[
                  styles.modelChip,
                  ttsEngine === 'neural' && styles.modelChipSelected,
                ]}>
                <Text
                  style={[
                    styles.modelChipText,
                    ttsEngine === 'neural' && {color: Colors.teal},
                  ]}>
                  TTS: Neural
                </Text>
              </Pressable>
              <Pressable
                onPress={() => handleSelectSttProvider('auto')}
                style={[
                  styles.modelChip,
                  sttProvider === 'auto' && styles.modelChipSelected,
                ]}>
                <Text
                  style={[
                    styles.modelChipText,
                    sttProvider === 'auto' && {color: Colors.teal},
                  ]}>
                  STT: Auto (Groq)
                </Text>
              </Pressable>
              <Pressable
                onPress={() => handleSelectSttProvider('local')}
                style={[
                  styles.modelChip,
                  sttProvider === 'local' && styles.modelChipSelected,
                ]}>
                <Text
                  style={[
                    styles.modelChipText,
                    sttProvider === 'local' && {color: Colors.teal},
                  ]}>
                  STT: Local
                </Text>
              </Pressable>
              {sttProvider === 'local' &&
                (['tiny.en', 'base.en', 'small.en'] as const).map(m => (
                  <Pressable
                    key={m}
                    onPress={() => handleSelectLocalSttModel(m)}
                    style={[
                      styles.modelChip,
                      localSttModel === m && styles.modelChipSelected,
                    ]}>
                    <Text
                      style={[
                        styles.modelChipText,
                        localSttModel === m && {color: Colors.teal},
                      ]}>
                      {m}
                    </Text>
                  </Pressable>
                ))}
              <Pressable
                onPress={() => setSttMode('whisper')}
                style={[
                  styles.modelChip,
                  sttMode === 'whisper' && styles.modelChipSelected,
                ]}>
                <Text
                  style={[
                    styles.modelChipText,
                    sttMode === 'whisper' && {color: Colors.teal},
                  ]}>
                  Mic: Cloud/Whisper
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setSttMode('device')}
                style={[
                  styles.modelChip,
                  sttMode === 'device' && styles.modelChipSelected,
                ]}>
                <Text
                  style={[
                    styles.modelChipText,
                    sttMode === 'device' && {color: Colors.teal},
                  ]}>
                  Mic: Device
                </Text>
              </Pressable>
              {[0.85, 1.0, 1.15, 1.25].map(rate => (
                <Pressable
                  key={rate}
                  onPress={() => handleSelectVoiceRate(rate)}
                  style={[
                    styles.modelChip,
                    Math.abs(voiceRate - rate) < 0.05 && styles.modelChipSelected,
                  ]}>
                  <Text
                    style={[
                      styles.modelChipText,
                      Math.abs(voiceRate - rate) < 0.05 && {color: Colors.teal},
                    ]}>
                    {rate}x
                  </Text>
                </Pressable>
              ))}
              {(voicePacksData?.packs || []).map(pack => {
                const selected = pack.id === voicePack;
                return (
                  <Pressable
                    key={pack.id}
                    onPress={() => handleSelectVoicePack(pack.id)}
                    style={[
                      styles.modelChip,
                      selected && styles.modelChipSelected,
                    ]}>
                    <Text
                      style={[
                        styles.modelChipText,
                        selected && {color: Colors.teal},
                      ]}>
                      {pack.name}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        )}

        {/* Live Voice Status Strip */}
        {(voiceState === 'listening' ||
          voiceState === 'speaking' ||
          voiceError) && (
          <View style={styles.voiceBanner}>
            <LiveWaveform
              active={voiceState === 'listening' || voiceState === 'speaking'}
              reactiveAudio
              bars={14}
            />
            <Text numberOfLines={1} style={styles.voiceBannerText}>
              {voiceError
                ? voiceError
                : voiceState === 'listening'
                  ? partialSpeech ||
                    (sttMode === 'whisper'
                      ? 'Recording for Whisper STT... tap Mic to stop'
                      : 'Listening... speak now')
                  : 'EDITH is speaking...'}
            </Text>
            {voiceState === 'speaking' && (
              <Pressable onPress={stopSpeaking} style={styles.stopSpeakBtn}>
                <Text style={styles.stopSpeakText}>Stop</Text>
              </Pressable>
            )}
          </View>
        )}

        {/* Messages or Empty Neural Core */}
        {messages.length === 0 ? (
          <ScrollView
            contentContainerStyle={styles.emptyWrap}
            showsVerticalScrollIndicator={false}>
            <ParticleOrb
              size={isMobile ? 124 : 150}
              variant={
                voiceState === 'speaking' || voiceState === 'listening'
                  ? voiceState
                  : 'active'
              }
              reactiveAudio
            />
            <Text style={styles.emptyTitle}>EDITH Neural Link Ready</Text>
            <Text style={styles.emptySub}>
              Type or tap the mic. Quick questions stay private on your PC; news and heavy tasks go to the cloud automatically.
            </Text>
            <View style={styles.quickPrompts}>
              {[
                'Check PC status and git status',
                'Run system hardware diagnostic',
                'Summarize my active tasks',
                'Start coding mode',
              ].map(prompt => (
                <Pressable
                  key={prompt}
                  onPress={() => sendMessageText(prompt)}
                  style={styles.quickChip}>
                  <Text style={styles.quickChipText}>{prompt}</Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>
        ) : (
          <FlashList
            ref={listRef}
            data={messages}
            extraData={statusText}
            estimatedItemSize={88}
            keyExtractor={item => item.id}
            contentContainerStyle={styles.msgListContent}
            onContentSizeChange={() =>
              listRef.current?.scrollToEnd({animated: true})
            }
            renderItem={({item}) => {
              const isUser = item.role === 'user';
              return (
                <View
                  style={[
                    styles.msgRow,
                    isUser ? styles.msgRowUser : styles.msgRowAssistant,
                  ]}>
                  <GlassCard
                    variant={isUser ? 'default' : 'featured'}
                    style={[
                      styles.msgBubble,
                      isUser ? styles.userBubble : styles.assistantBubble,
                    ]}>
                    <View style={styles.msgMetaRow}>
                      {isUser ? (
                        <Text style={styles.msgRole}>YOU</Text>
                      ) : (
                        <View style={styles.msgRoleRow}>
                          <Text style={styles.msgRole}>EDITH</Text>
                          <RouteBadge route={item.route} fallbackModel={item.modelUsed} />
                        </View>
                      )}
                      {!isUser && !item.isStreaming && item.content ? (
                        <Pressable
                          onPress={() => speakOutLoud(item.content.slice(0, 500))}
                          style={{padding: 2}}>
                          <Volume2 size={13} color={Colors.teal} />
                        </Pressable>
                      ) : null}
                      {item.isStreaming && (
                        <Text style={styles.streamingTag}>STREAMING</Text>
                      )}
                    </View>
                    {item.isStreaming && !item.content ? (
                      <View style={styles.statusCueRow}>
                        <ActivityIndicator size="small" color={Colors.cyan} />
                        <Text style={styles.statusCueText}>{statusText || 'Thinking…'}</Text>
                      </View>
                    ) : isUser || item.isStreaming ? (
                      <Text selectable style={styles.msgText}>
                        {item.content}
                      </Text>
                    ) : (
                      <MarkdownText text={item.content} style={styles.msgText} />
                    )}
                    {formatMessageDateTime(item.timestamp) ? (
                      <Text
                        style={[
                          styles.msgTimestamp,
                          isUser ? styles.msgTimestampUser : styles.msgTimestampAssistant,
                        ]}>
                        {formatMessageDateTime(item.timestamp)}
                      </Text>
                    ) : null}
                  </GlassCard>
                </View>
              );
            }}
          />
        )}

        {/* Composer with Push-to-Talk Mic */}
        <View style={styles.composerRow}>
          <Pressable
            onPress={handleMicPress}
            accessibilityRole="button"
            accessibilityLabel={voiceState === 'listening' ? 'Stop listening' : 'Speak to EDITH'}
            style={[
              styles.micBtn,
              voiceState === 'listening' && styles.micBtnActive,
            ]}>
            {voiceState === 'listening' ? (
              <MicOff size={17} color={Colors.bgBase} />
            ) : (
              <Mic size={17} color={Colors.teal} />
            )}
          </Pressable>

          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder="Message EDITH or tap Mic..."
            accessibilityLabel="Message EDITH"
            placeholderTextColor={Colors.textDim}
            multiline
            onSubmitEditing={handleSend}
            style={styles.composerInput}
          />

          {isStreaming ? (
            <Pressable
              onPress={handleStopStream}
              accessibilityRole="button"
              accessibilityLabel="Stop reply"
              style={styles.stopBtn}>
              <Square size={15} color={Colors.red} />
            </Pressable>
          ) : (
            <Pressable
              onPress={handleSend}
              accessibilityRole="button"
              accessibilityLabel="Send message"
              style={styles.sendBtn}>
              <Send size={15} color={Colors.bgBase} />
            </Pressable>
          )}
        </View>
      </View>
    </KeyboardAvoidingView>
  );
};

/** Shows where an answer came from: offline (local, private) or online (cloud). */
const RouteBadge: React.FC<{route?: RouteInfo; fallbackModel?: string}> = ({
  route,
  fallbackModel,
}) => {
  if (!route) {
    return fallbackModel ? (
      <Text numberOfLines={1} style={styles.routeModelOnly}>
        {fallbackModel}
      </Text>
    ) : null;
  }
  const online = route.mode === 'online_cloud';
  const unavailable = route.mode === 'unavailable';
  const color = unavailable ? Colors.amber : online ? Colors.sky : Colors.teal;
  const Icon = online ? Cloud : HardDrive;
  const label = unavailable ? 'Engines unreachable' : `${online ? 'Online' : 'Offline'} · ${route.model}`;
  return (
    <View style={[styles.routeBadge, {borderColor: color + '55', backgroundColor: color + '14'}]}>
      {!unavailable && <Icon size={10} color={color} />}
      <Text numberOfLines={1} style={[styles.routeText, {color}]}>
        {label}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  segment: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    padding: 2,
    borderRadius: Radii.full,
    backgroundColor: Colors.bgInput,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  segmentRow: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
  },
  segmentMobile: {
    alignSelf: 'stretch',
  },
  segmentBtnMobile: {
    flex: 1,
    justifyContent: 'center',
  },
  segmentBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: Radii.full,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  segmentText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textMuted,
  },
  msgRoleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  routeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: Radii.full,
    borderWidth: 1,
    flexShrink: 1,
  },
  routeText: {
    fontSize: 10.5,
    fontWeight: '600',
    flexShrink: 1,
  },
  routeModelOnly: {
    fontSize: 10.5,
    color: Colors.textMuted,
    flexShrink: 1,
  },
  drawerBackdrop: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    zIndex: 29,
    backgroundColor: Colors.bgOverlay,
  },
  root: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: Colors.bgBase,
  },
  sidebar: {
    width: 248,
    backgroundColor: Colors.bgElevated,
    borderRightWidth: 1,
    borderRightColor: Colors.borderSubtle,
  },
  sidebarMobile: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    zIndex: 30,
    width: '82%',
    maxWidth: 300,
    elevation: 12,
  },
  sidebarHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
  },
  sidebarHeaderBtns: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  newChatBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: Radii.sm,
    backgroundColor: Colors.tealGlow,
    borderWidth: 1,
    borderColor: Colors.borderActive,
  },
  newChatText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: Colors.teal,
  },
  closeDrawerBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  closeDrawerText: {
    fontSize: 12,
    color: Colors.textSecondary,
    fontWeight: '600',
  },
  convItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
  },
  convItemActive: {
    backgroundColor: Colors.tealGlow,
  },
  convTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  convTitle: {
    fontSize: 12.5,
    fontWeight: '500',
    color: Colors.textPrimary,
  },
  convMeta: {
    fontSize: 10.5,
    color: Colors.textMuted,
  },
  delIcon: {
    padding: 4,
  },
  chatArea: {
    flex: 1,
  },
  chatToolbar: {
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
    backgroundColor: Colors.bgElevated,
    paddingVertical: 8,
  },
  toolbarScroll: {
    paddingHorizontal: 12,
    alignItems: 'center',
    gap: 8,
  },
  pillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: Radii.sm,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  pillBtnActive: {
    borderColor: Colors.borderActive,
    backgroundColor: Colors.tealGlow,
  },
  pillText: {
    fontSize: 12,
    color: Colors.textPrimary,
    fontWeight: '500',
  },
  iconPill: {
    width: 30,
    height: 30,
    borderRadius: Radii.sm,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  offlineBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: Colors.redDim,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderDanger,
  },
  offlineText: {
    flex: 1,
    fontSize: 11.5,
    color: Colors.red,
    fontWeight: '600',
  },
  modelStrip: {
    maxHeight: 44,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
    backgroundColor: Colors.bgElevated,
  },
  voiceDrawer: {
    height: 44,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
    backgroundColor: Colors.bgElevated,
    justifyContent: 'center',
  },
  modelStripContent: {
    paddingHorizontal: 14,
    alignItems: 'center',
    gap: 8,
  },
  modelChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radii.sm,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  modelChipSelected: {
    borderColor: Colors.borderActive,
    backgroundColor: Colors.tealGlow,
  },
  modelChipText: {
    fontSize: 11.5,
    color: Colors.textSecondary,
    fontWeight: '500',
  },
  voiceBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: Colors.tealGlow,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderActive,
  },
  voiceBannerText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    color: Colors.teal,
    fontWeight: '500',
  },
  stopSpeakBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radii.sm,
    backgroundColor: Colors.redDim,
    borderWidth: 1,
    borderColor: Colors.borderDanger,
  },
  stopSpeakText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.red,
  },
  emptyWrap: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    gap: 10,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  emptySub: {
    fontSize: 12.5,
    color: Colors.textSecondary,
    textAlign: 'center',
    maxWidth: 420,
  },
  quickPrompts: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 8,
  },
  quickChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: Radii.md,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  quickChipText: {
    fontSize: 12,
    color: Colors.teal,
  },
  msgListContent: {
    padding: 14,
  },
  msgRow: {
    marginBottom: 10,
    flexDirection: 'row',
  },
  msgRowUser: {
    justifyContent: 'flex-end',
  },
  msgRowAssistant: {
    justifyContent: 'flex-start',
  },
  msgBubble: {
    maxWidth: '88%',
    padding: 12,
    gap: 5,
  },
  userBubble: {
    backgroundColor: Colors.bgCardHover,
  },
  assistantBubble: {
    backgroundColor: Colors.bgCard,
  },
  msgMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  msgRole: {
    fontSize: 9.5,
    fontWeight: '700',
    letterSpacing: 0.8,
    color: Colors.teal,
  },
  streamingTag: {
    fontSize: 9,
    fontWeight: '700',
    color: Colors.lime,
  },
  msgText: {
    fontSize: 14,
    color: Colors.textPrimary,
    lineHeight: 21,
  },
  msgTimestamp: {
    fontSize: 9.5,
    color: Colors.textDim,
    marginTop: 4,
    letterSpacing: 0.2,
  },
  msgTimestampUser: {
    textAlign: 'right',
  },
  msgTimestampAssistant: {
    textAlign: 'left',
  },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    padding: 10,
    borderTopWidth: 1,
    borderTopColor: Colors.borderSubtle,
    backgroundColor: Colors.bgElevated,
  },
  micBtn: {
    width: 40,
    height: 40,
    borderRadius: Radii.md,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderActive,
    alignItems: 'center',
    justifyContent: 'center',
  },
  micBtnActive: {
    backgroundColor: Colors.teal,
  },
  composerInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 40,
    maxHeight: 110,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    borderRadius: Radii.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
    color: Colors.textPrimary,
    fontSize: 13,
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: Radii.md,
    backgroundColor: Colors.teal,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopBtn: {
    width: 40,
    height: 40,
    borderRadius: Radii.md,
    backgroundColor: Colors.redDim,
    borderWidth: 1,
    borderColor: Colors.borderDanger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statusCueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 2,
  },
  statusCueText: {
    fontSize: 13,
    fontStyle: 'italic',
    color: Colors.cyan,
    letterSpacing: 0.2,
  },
});

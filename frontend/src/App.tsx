import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  Modal,
  Platform,
  Vibration,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import {QueryClientProvider, useQuery} from '@tanstack/react-query';
import {X} from 'lucide-react-native';

import {Colors, Radii, Typography} from './theme/tokens';
import {useResponsiveLayout} from './theme/styles';
import {
  BuilderSubTab,
  ConsumptionSubTab,
  NavSection,
  PendingActionItem,
} from './types';
import {hydrateStorage, kvGet, kvSet} from './storage/kv';
import {autoProbeApiBase} from './api/config';
import {api} from './api/client';
import {wsClient} from './api/ws';
import {queryClient, queryKeys} from './api/queryClient';
import {useSystemStore} from './stores/systemStore';
import {useVoiceStore} from './stores/voiceStore';
import {useChatStore} from './stores/chatStore';
import {useTraceStore} from './stores/traceStore';
import {
  hasNotificationPermission,
  requestNotificationPermission,
  showNativeNotification,
} from './utils/nativeNotify';
import {PermissionPromptModal} from './components/modals/PermissionPromptModal';
import {
  ensureMicPermission,
  speakSpokenResponse,
  startContinuousWakeListening,
  startsWithWakePhrase,
  stopContinuousWakeListening,
  subscribeVoiceEvents,
} from './utils/voiceBridge';

import {TopNavBar} from './components/layout/TopNavBar';
import {BottomTabBar} from './components/layout/BottomTabBar';
import {RightInspectorPanel} from './components/layout/RightInspectorPanel';
import {BootLoader} from './components/layout/BootLoader';
import {ActionConfirmationModal} from './components/modals/ActionConfirmationModal';
import {ServerConnectionModal} from './components/modals/ServerConnectionModal';
import {ProfileCardModal} from './components/modals/ProfileCardModal';
import {GlassCard} from './components/ui/GlassCard';

import {DashboardScreen} from './screens/DashboardScreen';
import {ChatAgentsScreen} from './screens/ChatAgentsScreen';
import {BuilderScreen} from './screens/BuilderScreen';
import {ConsumptionScreen} from './screens/ConsumptionScreen';
import {LifeScreen, LifeTab} from './screens/LifeScreen';
import {NotificationToasts} from './components/ui/NotificationToasts';
import {useNotifyStore} from './stores/notifyStore';
import {LifeNotification} from './api/life';

/** Web-only deep links: ?section=dashboard|life|agents|builder|consumption, ?sub=<tab> and ?skipBoot=1 */
function readWebParam(name: string): string | null {
  const w = (globalThis as any).window;
  if (Platform.OS !== 'web' || !w?.location) return null;
  try {
    return new URLSearchParams(w.location.search).get(name);
  } catch {
    return null;
  }
}
const WEB_SECTIONS: NavSection[] = ['dashboard', 'life', 'agents', 'builder', 'consumption'];
const initialSection = (): NavSection => {
  const s = readWebParam('section') as NavSection | null;
  return s && WEB_SECTIONS.includes(s) ? s : 'dashboard';
};

const AppShell: React.FC = () => {
  const {isMobile, showRightRailInline} = useResponsiveLayout();
  const [hydrated, setHydrated] = useState(false);
  const [isBooting, setIsBooting] = useState(readWebParam('skipBoot') !== '1');
  const [bootBackendReady, setBootBackendReady] = useState(false);
  const [activeSection, setActiveSection] = useState<NavSection>(initialSection);
  const webSub = readWebParam('sub');
  const [builderSubTab, setBuilderSubTab] = useState<BuilderSubTab>(
    initialSection() === 'builder' && webSub ? (webSub as BuilderSubTab) : 'modes',
  );
  const [lifeTab, setLifeTab] = useState<LifeTab>(
    initialSection() === 'life' && webSub ? (webSub as LifeTab) : 'money',
  );
  const [lifeKey, setLifeKey] = useState(0);
  const [consumptionSubTab, setConsumptionSubTab] = useState<ConsumptionSubTab>(
    initialSection() === 'consumption' && webSub ? (webSub as ConsumptionSubTab) : 'system',
  );
  const [inspectorOpenMobile, setInspectorOpenMobile] = useState(false);
  const [serverModalOpen, setServerModalOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [notifPromptOpen, setNotifPromptOpen] = useState(false);
  const [memoryExportOpen, setMemoryExportOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingActionItem | null>(
    null,
  );
  const greetedRef = useRef(false);
  const lastAudioAtRef = useRef(0);

  const isConnected = useSystemStore(s => s.isConnected);
  const operatorName = useSystemStore(s => s.operatorName);
  const wakeWordEnabled = useVoiceStore(s => s.wakeWordEnabled);
  const setConnected = useSystemStore(s => s.setConnected);
  const updateTelemetry = useSystemStore(s => s.updateTelemetry);
  const setHardwareInfo = useSystemStore(s => s.setHardwareInfo);
  const setOperatorProfile = useSystemStore(s => s.setOperatorProfile);

  const setState = useVoiceStore(s => s.setState);
  const setAudioLevel = useVoiceStore(s => s.setAudioLevel);
  const setLastTranscript = useVoiceStore(s => s.setLastTranscript);
  const hydratePreferences = useVoiceStore(s => s.hydratePreferences);
  const syncFromBackend = useVoiceStore(s => s.syncFromBackend);

  const addMessage = useChatStore(s => s.addMessage);
  const appendStreamToken = useChatStore(s => s.appendStreamToken);
  const finishStreaming = useChatStore(s => s.finishStreaming);
  const activeConversationId = useChatStore(s => s.activeConversationId);
  const setActiveConversationId = useChatStore(s => s.setActiveConversationId);
  const activeModel = useChatStore(s => s.activeModel);
  const setActiveModel = useChatStore(s => s.setActiveModel);
  const clearMessages = useChatStore(s => s.clearMessages);
  const {events: liveTrace, pushEvent} = useTraceStore();

  const {data: overview} = useQuery({
    queryKey: queryKeys.dashboard('today'),
    queryFn: () => api.getDashboardOverview('today'),
    enabled: hydrated && !isBooting && isConnected,
    refetchInterval: 20_000,
  });

  const navigateTo = useCallback(
    (section: NavSection, subTab?: BuilderSubTab | ConsumptionSubTab | LifeTab) => {
      setActiveSection(section);
      if (section === 'life' && subTab) {
        setLifeTab(subTab as LifeTab);
        setLifeKey(k => k + 1);
      } else if (section === 'builder' && subTab) {
        setBuilderSubTab(subTab as BuilderSubTab);
      } else if (section === 'consumption' && subTab) {
        setConsumptionSubTab(subTab as ConsumptionSubTab);
      }
    },
    [],
  );

  const triggerStartupGreeting = useCallback(async () => {
    if (greetedRef.current) return;
    greetedRef.current = true;

    const hr = new Date().getHours();
    const tod =
      hr < 5
        ? 'Burning the midnight oil'
        : hr < 12
        ? 'Good morning'
        : hr < 17
        ? 'Good afternoon'
        : 'Good evening';
    let greeting = `${tod}, Boss. All EDITH systems are online and standing by.`;

    try {
      const briefing = await api.getDailyBriefing();
      if (briefing?.spoken_summary) {
        greeting = briefing.spoken_summary;
      }
    } catch {}

    if (useChatStore.getState().messages.length === 0) {
      addMessage({
        role: 'assistant',
        content: greeting,
        modelUsed: useChatStore.getState().activeModel,
      });
    }

    const vs = useVoiceStore.getState();
    if (vs.ttsEnabled) {
      if (Platform.OS === 'android' || Platform.OS === 'web') {
        speakSpokenResponse(greeting, vs.voicePack, vs.voiceRate, vs.ttsEngine);
      } else {
        wsClient.send('SYNTHESIZE_AND_PLAY', {text: greeting});
      }
    }
  }, [addMessage]);

  const probeBackend = useCallback(async () => {
    try {
      const foundUrl = await autoProbeApiBase();
      if (!foundUrl) {
        // A single probe blip (backend event-loop stall, slow TTS, etc.) must
        // not flip us offline while the WebSocket is still alive and ticking.
        setConnected(wsClient.isOpen());
        return;
      }
      const health = await api.checkHealth();
      const detected =
        health.models.active_model || health.models.routing_model;
      setHardwareInfo(health.hardware, detected);
      setActiveModel(detected);
      useSystemStore.getState().setRouting({
        routingMode: health.models.routing_mode || 'auto',
        internet: health.models.internet ?? true,
        localEngine: health.models.local_engine ?? true,
        localModel: health.models.routing_model || null,
      });
      setConnected(true);
      setBootBackendReady(true);
      wsClient.refreshUrl();
      await syncFromBackend();
      api
        .getOperatorProfile()
        .then(prof => {
          if (prof?.name) setOperatorProfile(prof.name, prof.title);
        })
        .catch(() => {});
      triggerStartupGreeting();
    } catch {
      // Same consensus rule as above: trust a live socket over a failed probe.
      setConnected(wsClient.isOpen());
    }
  }, [
    setHardwareInfo,
    setActiveModel,
    setConnected,
    syncFromBackend,
    setOperatorProfile,
    triggerStartupGreeting,
  ]);

  useEffect(() => {
    let mounted = true;
    hydrateStorage().then(() => {
      if (!mounted) return;
      hydratePreferences();
      setHydrated(true);
      probeBackend().then(() => {
        wsClient.connect();
      });
    });

    // Auto-enter app smoothly after 2.2s on startup even if backend is offline
    const bootFallback = setTimeout(() => {
      setIsBooting(false);
      if (kvGet('edith_notif_prompted') !== 'true') {
        hasNotificationPermission()
          .then(granted => {
            if (!granted && mounted) {
              setNotifPromptOpen(true);
            }
          })
          .catch(() => {});
      }
    }, 2200);

    const bootProbeTimer = setInterval(() => {
      if (!useSystemStore.getState().isConnected) {
        probeBackend();
      }
    }, 10000);

    // Keep the engine status pill honest (internet / local model can come and go).
    const routingTimer = setInterval(() => {
      if (!useSystemStore.getState().isConnected) return;
      api
        .getRouting()
        .then(r =>
          useSystemStore.getState().setRouting({
            routingMode: r.mode,
            internet: r.internet,
            localEngine: r.local_engine,
            localModel: r.local_model,
          }),
        )
        .catch(() => {});
    }, 20000);

    const unsubs = [
      wsClient.on('CONNECTION_STATUS', payload => {
        setConnected(Boolean(payload?.connected));
        if (payload?.connected) {
          probeBackend();
        }
      }),
      wsClient.on('TELEMETRY', payload => {
        if (payload) updateTelemetry(payload);
      }),
      wsClient.on('VOICE_STATE_CHANGED', payload => {
        if (payload?.state) setState(payload.state);
      }),
      wsClient.on('AUDIO_LEVEL', payload => {
        if (typeof payload?.level === 'number') {
          const now = Date.now();
          if (now - lastAudioAtRef.current >= 100) {
            lastAudioAtRef.current = now;
            setAudioLevel(payload.level);
          }
        }
      }),
      wsClient.on('WAKE_WORD_DETECTED', () => {
        setState('listening');
      }),
      wsClient.on('ACTION_REQUIRED', payload => {
        if (payload?.action_id) {
          setPendingAction(payload as PendingActionItem);
        }
      }),
      wsClient.on('REASONING_TRACE', payload => {
        if (payload?.title) {
          pushEvent(payload);
        }
      }),
      wsClient.on('NOTIFICATION', payload => {
        if (!payload?.id) return;
        useNotifyStore.getState().push(payload as LifeNotification);
        showNativeNotification(payload.title, payload.body, payload.level);
        queryClient.invalidateQueries({queryKey: ['life']});
        if (Platform.OS !== 'web') {
          // Sentry alerts get a long buzz pattern; everything else a short tap.
          if (payload.level === 'alert') Vibration.vibrate([0, 450, 200, 450, 200, 450]);
          else if (payload.level === 'warn') Vibration.vibrate([0, 200, 120, 200]);
          else Vibration.vibrate(80);
        }
      }),
      wsClient.on('DATA_CHANGED', () => {
        queryClient.invalidateQueries({queryKey: ['life']});
      }),
      wsClient.on('FOCUS_STATE', () => {
        queryClient.invalidateQueries({queryKey: ['desktop', 'focus']});
      }),
      wsClient.on('CLIPBOARD_ITEM', () => {
        queryClient.invalidateQueries({queryKey: ['desktop', 'clipboard']});
      }),
      wsClient.on('USER_SPEECH_FINAL', payload => {
        const text = payload?.text;
        if (!text) return;
        setLastTranscript(text);
        setState('processing');
        addMessage({role: 'user', content: text});
        addMessage({
          role: 'assistant',
          content: '',
          modelUsed: activeModel,
          isStreaming: true,
        });
        api.streamChat(
          [{role: 'user', content: text}],
          activeConversationId,
          convId => {
            if (convId && !activeConversationId) {
              setActiveConversationId(convId);
            }
          },
          token => appendStreamToken(token),
          (_convId, spokenText) => {
            finishStreaming();
            setState('idle');
            queryClient.invalidateQueries({queryKey: queryKeys.conversations});
            const vs = useVoiceStore.getState();
            if (vs.ttsEnabled && spokenText) {
              if (Platform.OS === 'android' || Platform.OS === 'web') {
                speakSpokenResponse(spokenText, vs.voicePack, vs.voiceRate, vs.ttsEngine);
              } else {
                wsClient.send('SYNTHESIZE_AND_PLAY', {text: spokenText});
              }
            }
          },
          err => {
            const chat = useChatStore.getState();
            const last = chat.messages[chat.messages.length - 1];
            appendStreamToken(last?.content ? `\n\n${err}` : err);
            finishStreaming();
            setState('idle');
          },
          route => {
            useChatStore.getState().setLastAssistantRoute(route);
            useSystemStore.getState().setLastRoute(route);
          },
          ev => {
            if (ev.type === 'status' && ev.text) {
              useChatStore.getState().setStatusText(ev.text);
            } else if (ev.type === 'life') {
              queryClient.invalidateQueries({queryKey: ['life']});
            }
          },
          'voice',
        );
      }),
    ];

    return () => {
      mounted = false;
      clearTimeout(bootFallback);
      clearInterval(bootProbeTimer);
      clearInterval(routingTimer);
      unsubs.forEach(u => u());
      wsClient.close();
    };
  }, [
    probeBackend,
    setConnected,
    updateTelemetry,
    setState,
    setAudioLevel,
    pushEvent,
    setLastTranscript,
    addMessage,
    activeModel,
    activeConversationId,
    setActiveConversationId,
    appendStreamToken,
    finishStreaming,
    hydratePreferences,
  ]);

  // Silent continuous AudioRecord wake-word listening on Android (zero beeps, adaptive noise gate)
  useEffect(() => {
    if (Platform.OS !== 'android' || !hydrated || isBooting || !wakeWordEnabled || !isConnected) {
      if (Platform.OS === 'android' && hydrated && !wakeWordEnabled) {
        stopContinuousWakeListening().catch(() => {});
      }
      return;
    }
    let active = true;
    let followUpUntil = 0;

    const unsub = subscribeVoiceEvents({
      onWakeTranscript: txt => {
        if (!active) return;
        const vs = useVoiceStore.getState();
        const chat = useChatStore.getState();
        if (vs.manualMicActive || !vs.wakeWordEnabled || chat.isStreaming) return;

        const clean = txt.trim();
        if (!clean) return;

        const wakeHit = startsWithWakePhrase(clean);
        const inFollowUp = Date.now() < followUpUntil;
        if (!wakeHit && !inFollowUp) {
          return;
        }

        followUpUntil = 0;
        const stripped = clean
          .replace(/^(um |uh |so |oh )?((hey|hi|hello|ok|okay|yo)[,!.]?\s+)?(edith|bulbasaur)[,!.\s]*/i, '')
          .trim();

        if (!stripped && wakeHit) {
          followUpUntil = Date.now() + 10_000;
          if (vs.ttsEnabled) {
            speakSpokenResponse('Yes, Boss?', vs.voicePack, vs.voiceRate, vs.ttsEngine);
          }
          return;
        }

        const promptToSend = stripped || clean;
        setActiveSection('agents');
        setLastTranscript(promptToSend);
        setState('processing');
        addMessage({role: 'user', content: promptToSend});
        addMessage({
          role: 'assistant',
          content: '',
          modelUsed: chat.activeModel,
          isStreaming: true,
        });
        api.streamChat(
          [{role: 'user', content: promptToSend}],
          chat.activeConversationId,
          convId => {
            if (convId && !useChatStore.getState().activeConversationId) {
              setActiveConversationId(convId);
            }
          },
          token => appendStreamToken(token),
          (_convId, spokenText) => {
            finishStreaming();
            setState('idle');
            followUpUntil = Date.now() + 10_000;
            queryClient.invalidateQueries({queryKey: queryKeys.conversations});
            const cur = useVoiceStore.getState();
            if (cur.ttsEnabled && spokenText) {
              speakSpokenResponse(spokenText, cur.voicePack, cur.voiceRate, cur.ttsEngine);
            }
          },
          err => {
            const c = useChatStore.getState();
            const last = c.messages[c.messages.length - 1];
            appendStreamToken(last?.content ? `\n\n${err}` : err);
            finishStreaming();
            setState('idle');
          },
          route => {
            useChatStore.getState().setLastAssistantRoute(route);
            useSystemStore.getState().setLastRoute(route);
          },
          ev => {
            if (ev.type === 'status' && ev.text) {
              useChatStore.getState().setStatusText(ev.text);
            } else if (ev.type === 'life') {
              queryClient.invalidateQueries({queryKey: ['life']});
            }
          },
          'voice',
        );
      },
      onSpeakDone: () => {
        if (active && useVoiceStore.getState().wakeWordEnabled) {
          followUpUntil = Date.now() + 10_000;
        }
      },
    });

    ensureMicPermission()
      .then(ok => {
        if (ok && active) {
          startContinuousWakeListening(true).catch(() => {});
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      unsub();
      stopContinuousWakeListening().catch(() => {});
    };
  }, [
    hydrated,
    isBooting,
    wakeWordEnabled,
    isConnected,
    addMessage,
    appendStreamToken,
    finishStreaming,
    setActiveConversationId,
    setLastTranscript,
    setState,
  ]);

  if (!hydrated) {
    return <View style={styles.loadingBlank} />;
  }

  if (isBooting) {
    return (
      <SafeAreaView
        style={styles.safeArea}
        edges={['top', 'bottom', 'left', 'right']}>
        <StatusBar barStyle="light-content" backgroundColor={Colors.bgBase} />
        <BootLoader
          backendReady={bootBackendReady}
          onComplete={() => setIsBooting(false)}
          onOpenServerSettings={() => setServerModalOpen(true)}
        />
        {serverModalOpen && (
          <ServerConnectionModal
            visible={serverModalOpen}
            onClose={() => setServerModalOpen(false)}
            onSaved={probeBackend}
          />
        )}
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="light-content" backgroundColor={Colors.bgBase} />

      <TopNavBar
        activeSection={activeSection}
        onSelectSection={sec => navigateTo(sec)}
        onNewChat={() => {
          clearMessages();
          navigateTo('agents');
        }}
        onOpenServerSettings={() => setServerModalOpen(true)}
        onOpenProfile={() => setProfileModalOpen(true)}
        isConnected={isConnected}
        operatorName={operatorName}
      />

      <View style={styles.workspace}>
        <View style={styles.mainPane}>
          {activeSection === 'dashboard' && (
            <DashboardScreen onNavigate={navigateTo} />
          )}
          {activeSection === 'life' && <LifeScreen key={lifeKey} initialTab={lifeTab} />}
          {activeSection === 'agents' && (
            <ChatAgentsScreen
              onOpenServerSettings={() => setServerModalOpen(true)}
            />
          )}
          {activeSection === 'builder' && (
            <BuilderScreen initialSubTab={builderSubTab} />
          )}
          {activeSection === 'consumption' && (
            <ConsumptionScreen initialSubTab={consumptionSubTab} />
          )}
        </View>

        {showRightRailInline && (
          <RightInspectorPanel
            overview={overview}
            liveTrace={liveTrace}
            panelWidth={320}
            onExportMemory={() => setMemoryExportOpen(true)}
            onNavigateMemory={() => navigateTo('consumption', 'memory')}
          />
        )}
      </View>

      {/* Dedicated Bottom Tab Bar on Phones */}
      {isMobile && (
        <BottomTabBar
          activeSection={activeSection}
          onSelectSection={sec => navigateTo(sec)}
        />
      )}

      {/* Mobile Inspector Slide-over Modal */}
      {!showRightRailInline && inspectorOpenMobile && (
        <Modal
          visible={inspectorOpenMobile}
          transparent
          animationType="slide"
          onRequestClose={() => setInspectorOpenMobile(false)}>
          <View style={styles.mobileSheetOverlay}>
            <SafeAreaView style={styles.mobileSheet} edges={['top', 'bottom']}>
              <Pressable
                onPress={() => setInspectorOpenMobile(false)}
                style={styles.mobileSheetClose}>
                <X size={18} color={Colors.textPrimary} />
              </Pressable>
              <RightInspectorPanel
                overview={overview}
                liveTrace={liveTrace}
                panelWidth={320}
                onExportMemory={() => {
                  setInspectorOpenMobile(false);
                  setMemoryExportOpen(true);
                }}
                onNavigateMemory={() => {
                  setInspectorOpenMobile(false);
                  navigateTo('consumption', 'memory');
                }}
              />
            </SafeAreaView>
          </View>
        </Modal>
      )}

      {/* Memory Snapshot Export Modal */}
      {memoryExportOpen && (
        <Modal
          visible={memoryExportOpen}
          transparent
          animationType="fade"
          onRequestClose={() => setMemoryExportOpen(false)}>
          <View style={styles.modalOverlay}>
            <GlassCard variant="featured" style={styles.exportCard}>
              <View style={styles.exportHeader}>
                <Text style={Typography.h2}>Memory Snapshot Export</Text>
                <Pressable onPress={() => setMemoryExportOpen(false)}>
                  <X size={16} color={Colors.textSecondary} />
                </Pressable>
              </View>
              <Text selectable style={styles.exportBody}>
                {(overview?.memory_snapshot?.top_facts || [])
                  .map(f => `[${f.category}] ${f.content}`)
                  .join('\n\n') ||
                  overview?.memory_snapshot?.summary ||
                  'No stored facts yet.'}
              </Text>
            </GlassCard>
          </View>
        </Modal>
      )}

      <NotificationToasts
        onOpen={(_n: LifeNotification) => navigateTo('life', 'inbox')}
      />

      {pendingAction && (
        <ActionConfirmationModal
          action={pendingAction}
          onDismiss={() => setPendingAction(null)}
          onResolved={() => {
            setPendingAction(null);
            queryClient.invalidateQueries({queryKey: queryKeys.auditLogs});
            queryClient.invalidateQueries({queryKey: queryKeys.dashboard('today')});
          }}
        />
      )}

      {profileModalOpen && (
        <ProfileCardModal
          visible={profileModalOpen}
          onClose={() => setProfileModalOpen(false)}
          onOpenServerSettings={() => setServerModalOpen(true)}
          onOpenInspector={
            !showRightRailInline ? () => setInspectorOpenMobile(true) : undefined
          }
        />
      )}

      {serverModalOpen && (
        <ServerConnectionModal
          visible={serverModalOpen}
          onClose={() => setServerModalOpen(false)}
          onSaved={probeBackend}
        />
      )}

      <PermissionPromptModal
        visible={notifPromptOpen}
        kind="notifications"
        onDismiss={() => {
          kvSet('edith_notif_prompted', 'true');
          setNotifPromptOpen(false);
        }}
        onAllow={() => {
          kvSet('edith_notif_prompted', 'true');
          setNotifPromptOpen(false);
          requestNotificationPermission().catch(() => {});
        }}
      />
    </SafeAreaView>
  );
};

export default function App() {
  return (
    <GestureHandlerRootView style={styles.flex1}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <AppShell />
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  flex1: {
    flex: 1,
  },
  loadingBlank: {
    flex: 1,
    backgroundColor: Colors.bgBase,
  },
  safeArea: {
    flex: 1,
    backgroundColor: Colors.bgBase,
  },
  workspace: {
    flex: 1,
    flexDirection: 'row',
  },
  mainPane: {
    flex: 1,
    minWidth: 0,
  },
  mobileSheetOverlay: {
    flex: 1,
    backgroundColor: Colors.bgOverlay,
    alignItems: 'flex-end',
  },
  mobileSheet: {
    flex: 1,
    width: 320,
    backgroundColor: Colors.bgElevated,
  },
  mobileSheetClose: {
    position: 'absolute',
    top: 12,
    right: 12,
    zIndex: 10,
    padding: 6,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: Colors.bgOverlay,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  exportCard: {
    width: '100%',
    maxWidth: 440,
    padding: 18,
    gap: 12,
    borderRadius: Radii.lg,
  },
  exportHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  exportBody: {
    fontSize: 12.5,
    color: Colors.textSecondary,
    lineHeight: 19,
  },
});

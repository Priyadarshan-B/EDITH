import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  Modal,
  Platform,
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
import {hydrateStorage} from './storage/kv';
import {autoProbeApiBase} from './api/config';
import {api} from './api/client';
import {wsClient} from './api/ws';
import {queryClient, queryKeys} from './api/queryClient';
import {useSystemStore} from './stores/systemStore';
import {useVoiceStore} from './stores/voiceStore';
import {useChatStore} from './stores/chatStore';
import {useTraceStore} from './stores/traceStore';
import {speakSpokenResponse} from './utils/voiceBridge';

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

const AppShell: React.FC = () => {
  const {isMobile, showRightRailInline} = useResponsiveLayout();
  const [hydrated, setHydrated] = useState(false);
  const [isBooting, setIsBooting] = useState(true);
  const [bootBackendReady, setBootBackendReady] = useState(false);
  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [builderSubTab, setBuilderSubTab] = useState<BuilderSubTab>('workspaces');
  const [consumptionSubTab, setConsumptionSubTab] =
    useState<ConsumptionSubTab>('system');
  const [inspectorOpenMobile, setInspectorOpenMobile] = useState(false);
  const [serverModalOpen, setServerModalOpen] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [memoryExportOpen, setMemoryExportOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingActionItem | null>(
    null,
  );
  const greetedRef = useRef(false);
  const lastAudioAtRef = useRef(0);

  const isConnected = useSystemStore(s => s.isConnected);
  const operatorName = useSystemStore(s => s.operatorName);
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
    (section: NavSection, subTab?: BuilderSubTab | ConsumptionSubTab) => {
      setActiveSection(section);
      if (section === 'builder' && subTab) {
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
      hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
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
        speakSpokenResponse(greeting, vs.voicePack, vs.voiceRate);
      } else {
        wsClient.send('SYNTHESIZE_AND_PLAY', {text: greeting});
      }
    }
  }, [addMessage]);

  const probeBackend = useCallback(async () => {
    try {
      const foundUrl = await autoProbeApiBase();
      if (!foundUrl) {
        setConnected(false);
        return;
      }
      const health = await api.checkHealth();
      const detected =
        health.models.active_model || health.models.routing_model;
      setHardwareInfo(health.hardware, detected);
      setActiveModel(detected);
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
      setConnected(false);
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
    }, 2200);

    const bootProbeTimer = setInterval(() => {
      if (!useSystemStore.getState().isConnected) {
        probeBackend();
      }
    }, 10000);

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
                speakSpokenResponse(spokenText, vs.voicePack, vs.voiceRate);
              } else {
                wsClient.send('SYNTHESIZE_AND_PLAY', {text: spokenText});
              }
            }
          },
          err => {
            appendStreamToken(`\n[Voice Error: ${err}]`);
            finishStreaming();
            setState('idle');
          },
        );
      }),
    ];

    return () => {
      mounted = false;
      clearTimeout(bootFallback);
      clearInterval(bootProbeTimer);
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

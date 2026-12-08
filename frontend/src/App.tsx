import React, {useCallback, useEffect, useState} from 'react';
import {
  Modal,
  Pressable,
  SafeAreaView,
  StatusBar,
  StyleSheet,
  View,
} from 'react-native';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import {QueryClientProvider, useQuery} from '@tanstack/react-query';
import {X} from 'lucide-react-native';

import {Colors} from './theme/tokens';
import {useResponsiveLayout} from './theme/styles';
import {NavSection, PendingActionItem} from './types';
import {hydrateStorage} from './storage/kv';
import {api} from './api/client';
import {wsClient} from './api/ws';
import {queryClient, queryKeys} from './api/queryClient';
import {useSystemStore} from './stores/systemStore';
import {useVoiceStore} from './stores/voiceStore';
import {useChatStore} from './stores/chatStore';
import {useTraceStore} from './stores/traceStore';

import {TopNavBar} from './components/layout/TopNavBar';
import {RightInspectorPanel} from './components/layout/RightInspectorPanel';
import {BootLoader} from './components/layout/BootLoader';
import {ActionConfirmationModal} from './components/modals/ActionConfirmationModal';
import {ServerConnectionModal} from './components/modals/ServerConnectionModal';

import {DashboardScreen} from './screens/DashboardScreen';
import {ChatAgentsScreen} from './screens/ChatAgentsScreen';
import {BuilderScreen} from './screens/BuilderScreen';
import {ConsumptionScreen} from './screens/ConsumptionScreen';

const AppShell: React.FC = () => {
  const {showRightRailInline} = useResponsiveLayout();
  const [hydrated, setHydrated] = useState(false);
  const [isBooting, setIsBooting] = useState(true);
  const [bootBackendReady, setBootBackendReady] = useState(false);
  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [inspectorOpenMobile, setInspectorOpenMobile] = useState(false);
  const [serverModalOpen, setServerModalOpen] = useState(false);
  const [pendingAction, setPendingAction] = useState<PendingActionItem | null>(
    null,
  );

  const {
    isConnected,
    operatorName,
    setConnected,
    updateTelemetry,
    setHardwareInfo,
    setOperatorProfile,
  } = useSystemStore();
  const {setState, setAudioLevel, setLastTranscript, hydratePreferences, syncFromBackend} =
    useVoiceStore();
  const {
    addMessage,
    appendStreamToken,
    finishStreaming,
    activeConversationId,
    setActiveConversationId,
    activeModel,
    setActiveModel,
    clearMessages,
  } = useChatStore();
  const {events: liveTrace, pushEvent} = useTraceStore();

  const {data: overview} = useQuery({
    queryKey: queryKeys.dashboard('today'),
    queryFn: () => api.getDashboardOverview('today'),
    enabled: hydrated && !isBooting && isConnected,
    refetchInterval: 20_000,
  });

  const probeBackend = useCallback(async () => {
    try {
      const health = await api.checkHealth();
      const detected =
        health.models.active_model || health.models.routing_model;
      setHardwareInfo(health.hardware, detected);
      setActiveModel(detected);
      setConnected(true);
      setBootBackendReady(true);
      syncFromBackend();
      api
        .getOperatorProfile()
        .then(prof => {
          if (prof?.name) setOperatorProfile(prof.name, prof.title);
        })
        .catch(() => {});
    } catch {
      setConnected(false);
    }
  }, [setHardwareInfo, setActiveModel, setConnected, syncFromBackend, setOperatorProfile]);

  useEffect(() => {
    let mounted = true;
    hydrateStorage().then(() => {
      if (!mounted) return;
      hydratePreferences();
      setHydrated(true);
      probeBackend();
      wsClient.connect();
    });

    // Retry health probe briefly during startup
    const bootProbeTimer = setInterval(() => {
      if (!useSystemStore.getState().isConnected) {
        probeBackend();
      }
    }, 1500);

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
        if (typeof payload?.level === 'number') setAudioLevel(payload.level);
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
          () => {
            finishStreaming();
            setState('idle');
            queryClient.invalidateQueries({queryKey: queryKeys.conversations});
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
      <>
        <StatusBar barStyle="light-content" backgroundColor={Colors.bgBase} />
        <BootLoader
          backendReady={bootBackendReady}
          onComplete={() => setIsBooting(false)}
          onOpenServerSettings={() => setServerModalOpen(true)}
        />
        <ServerConnectionModal
          visible={serverModalOpen}
          onClose={() => setServerModalOpen(false)}
          onSaved={probeBackend}
        />
      </>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="light-content" backgroundColor={Colors.bgBase} />

      <TopNavBar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        onNewChat={() => {
          clearMessages();
          setActiveSection('agents');
        }}
        onOpenServerSettings={() => setServerModalOpen(true)}
        onToggleInspector={() => setInspectorOpenMobile(true)}
        isConnected={isConnected}
        operatorName={operatorName}
      />

      <View style={styles.workspace}>
        <View style={styles.mainPane}>
          {activeSection === 'dashboard' && (
            <DashboardScreen onNavigate={setActiveSection} />
          )}
          {activeSection === 'agents' && <ChatAgentsScreen />}
          {activeSection === 'builder' && <BuilderScreen />}
          {activeSection === 'consumption' && <ConsumptionScreen />}
        </View>

        {showRightRailInline && (
          <RightInspectorPanel
            overview={overview}
            liveTrace={liveTrace}
            onNavigateMemory={() => setActiveSection('consumption')}
          />
        )}
      </View>

      {/* Mobile Inspector Slide-over Modal */}
      {!showRightRailInline && (
        <Modal
          visible={inspectorOpenMobile}
          transparent
          animationType="slide"
          onRequestClose={() => setInspectorOpenMobile(false)}>
          <View style={styles.mobileSheetOverlay}>
            <View style={styles.mobileSheet}>
              <Pressable
                onPress={() => setInspectorOpenMobile(false)}
                style={styles.mobileSheetClose}>
                <X size={18} color={Colors.textPrimary} />
              </Pressable>
              <RightInspectorPanel
                overview={overview}
                liveTrace={liveTrace}
                panelWidth={320}
                onNavigateMemory={() => {
                  setInspectorOpenMobile(false);
                  setActiveSection('consumption');
                }}
              />
            </View>
          </View>
        </Modal>
      )}

      <ActionConfirmationModal
        action={pendingAction}
        onDismiss={() => setPendingAction(null)}
        onResolved={() => {
          setPendingAction(null);
          queryClient.invalidateQueries({queryKey: queryKeys.auditLogs});
          queryClient.invalidateQueries({queryKey: queryKeys.dashboard('today')});
        }}
      />

      <ServerConnectionModal
        visible={serverModalOpen}
        onClose={() => setServerModalOpen(false)}
        onSaved={probeBackend}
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
});

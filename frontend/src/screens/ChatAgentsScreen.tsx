import React, {useEffect, useRef, useState} from 'react';
import {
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
  Cpu,
  MessageSquare,
  Mic,
  MicOff,
  Plus,
  Send,
  Square,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react-native';
import {Colors, Radii, Typography} from '../theme/tokens';
import {useResponsiveLayout} from '../theme/styles';
import {api} from '../api/client';
import {wsClient} from '../api/ws';
import {queryKeys} from '../api/queryClient';
import {useChatStore} from '../stores/chatStore';
import {useVoiceStore} from '../stores/voiceStore';
import {ChatMessage} from '../types';
import {ParticleOrb} from '../components/ui/ParticleOrb';
import {LiveWaveform} from '../components/ui/LiveWaveform';
import {GlassCard} from '../components/ui/GlassCard';

export const ChatAgentsScreen: React.FC = () => {
  const {isMobile} = useResponsiveLayout();
  const qc = useQueryClient();
  const [input, setInput] = useState('');
  const [showSidebar, setShowSidebar] = useState(!isMobile);
  const [showModels, setShowModels] = useState(false);
  const abortRef = useRef<(() => void) | null>(null);
  const listRef = useRef<FlashList<ChatMessage>>(null);

  const {
    messages,
    activeConversationId,
    isStreaming,
    activeModel,
    setActiveConversationId,
    setMessages,
    addMessage,
    appendStreamToken,
    finishStreaming,
    setActiveModel,
    clearMessages,
  } = useChatStore();

  const {
    state: voiceState,
    wakeWordEnabled,
    ttsEnabled,
    audioLevel,
    setWakeWordEnabled,
    setTtsEnabled,
  } = useVoiceStore();

  const {data: conversations = []} = useQuery({
    queryKey: queryKeys.conversations,
    queryFn: () => api.getConversations(30, 0),
  });

  const {data: modelsData} = useQuery({
    queryKey: queryKeys.models,
    queryFn: () => api.getModels(),
  });

  useEffect(() => {
    if (modelsData?.active_model) {
      setActiveModel(modelsData.active_model);
    }
  }, [modelsData?.active_model, setActiveModel]);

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

    const historyPayload = [
      ...messages.map(m => ({role: m.role, content: m.content})),
      {role: 'user', content: text},
    ];

    addMessage({role: 'user', content: text});
    addMessage({
      role: 'assistant',
      content: '',
      modelUsed: activeModel,
      isStreaming: true,
    });

    abortRef.current = api.streamChat(
      historyPayload,
      activeConversationId,
      convId => {
        if (convId && !activeConversationId) {
          setActiveConversationId(convId);
        }
      },
      token => appendStreamToken(token),
      convId => {
        finishStreaming();
        abortRef.current = null;
        if (convId) {
          setActiveConversationId(convId);
          qc.invalidateQueries({queryKey: queryKeys.conversations});
          qc.invalidateQueries({queryKey: queryKeys.dashboard('today')});
        }
      },
      err => {
        appendStreamToken(`\n[Error: ${err}]`);
        finishStreaming();
        abortRef.current = null;
      },
    );
  };

  const handleStopStream = () => {
    abortRef.current?.();
    abortRef.current = null;
    finishStreaming();
  };

  const handleSwitchModel = async (name: string, provider?: string) => {
    setShowModels(false);
    setActiveModel(name);
    try {
      await api.switchModel(name, provider);
      qc.invalidateQueries({queryKey: queryKeys.models});
    } catch {}
  };

  const toggleWakeWord = () => {
    const next = !wakeWordEnabled;
    setWakeWordEnabled(next);
    wsClient.send('SET_WAKE_WORD', {enabled: next});
  };

  const allModels = [
    ...(modelsData?.suggested_local_models || []),
    ...(modelsData?.cloud_models || []),
  ];

  return (
    <View style={styles.root}>
      {/* Conversations Sidebar */}
      {showSidebar && (
        <View style={[styles.sidebar, isMobile && styles.sidebarMobile]}>
          <View style={styles.sidebarHeader}>
            <Text style={Typography.label}>CONVERSATIONS</Text>
            <Pressable
              onPress={() => {
                clearMessages();
                if (isMobile) setShowSidebar(false);
              }}
              style={styles.newChatBtn}>
              <Plus size={13} color={Colors.teal} />
              <Text style={styles.newChatText}>New</Text>
            </Pressable>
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
          <View style={styles.toolbarLeft}>
            <Pressable
              onPress={() => setShowSidebar(s => !s)}
              style={styles.pillBtn}>
              <MessageSquare size={13} color={Colors.teal} />
              <Text style={styles.pillText}>
                {showSidebar ? 'Hide Chats' : 'Chats'}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setShowModels(m => !m)}
              style={styles.pillBtn}>
              <Cpu size={13} color={Colors.cyan} />
              <Text style={styles.pillText}>{activeModel}</Text>
            </Pressable>
          </View>

          <View style={styles.toolbarRight}>
            <LiveWaveform
              active={voiceState === 'listening' || voiceState === 'speaking'}
              audioLevel={audioLevel}
              bars={10}
            />
            <Pressable onPress={toggleWakeWord} style={styles.iconPill}>
              {wakeWordEnabled ? (
                <Mic size={14} color={Colors.teal} />
              ) : (
                <MicOff size={14} color={Colors.textMuted} />
              )}
            </Pressable>
            <Pressable
              onPress={() => setTtsEnabled(!ttsEnabled)}
              style={styles.iconPill}>
              {ttsEnabled ? (
                <Volume2 size={14} color={Colors.teal} />
              ) : (
                <VolumeX size={14} color={Colors.textMuted} />
              )}
            </Pressable>
          </View>
        </View>

        {/* Inline Model Picker */}
        {showModels && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.modelStrip}
            contentContainerStyle={styles.modelStripContent}>
            {allModels.map(m => {
              const selected = m.name === activeModel;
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

        {/* Messages or Empty Neural Core */}
        {messages.length === 0 ? (
          <View style={styles.emptyWrap}>
            <ParticleOrb
              size={150}
              variant={
                voiceState === 'speaking' || voiceState === 'listening'
                  ? voiceState
                  : 'active'
              }
              audioLevel={audioLevel}
            />
            <Text style={styles.emptyTitle}>EDITH Neural Link Ready</Text>
            <Text style={styles.emptySub}>
              Ask anything, trigger MCP tools, inspect workspaces, or speak via wake-word.
            </Text>
            <View style={styles.quickPrompts}>
              {[
                'Run system hardware diagnostic',
                'Check git status and recent changes',
                'Summarize my active tasks',
              ].map(prompt => (
                <Pressable
                  key={prompt}
                  onPress={() => setInput(prompt)}
                  style={styles.quickChip}>
                  <Text style={styles.quickChipText}>{prompt}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : (
          <FlashList
            ref={listRef}
            data={messages}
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
                      <Text style={styles.msgRole}>
                        {isUser ? 'YOU' : `EDITH • ${item.modelUsed || activeModel}`}
                      </Text>
                      {item.isStreaming && (
                        <Text style={styles.streamingTag}>STREAMING</Text>
                      )}
                    </View>
                    <Text selectable style={styles.msgText}>
                      {item.content || (item.isStreaming ? '...' : '')}
                    </Text>
                  </GlassCard>
                </View>
              );
            }}
          />
        )}

        {/* Composer */}
        <View style={styles.composerRow}>
          <TextInput
            value={input}
            onChangeText={setInput}
            placeholder="Message EDITH or run a command..."
            placeholderTextColor={Colors.textDim}
            multiline
            onSubmitEditing={handleSend}
            style={styles.composerInput}
          />
          {isStreaming ? (
            <Pressable onPress={handleStopStream} style={styles.stopBtn}>
              <Square size={15} color={Colors.red} />
            </Pressable>
          ) : (
            <Pressable onPress={handleSend} style={styles.sendBtn}>
              <Send size={15} color={Colors.bgBase} />
            </Pressable>
          )}
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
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
    zIndex: 20,
    width: 260,
  },
  sidebarHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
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
  convItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(27, 37, 49, 0.5)',
  },
  convItemActive: {
    backgroundColor: 'rgba(45, 212, 191, 0.08)',
  },
  convTextCol: {
    flex: 1,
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
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
    backgroundColor: Colors.bgElevated,
  },
  toolbarLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  toolbarRight: {
    flexDirection: 'row',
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
  modelStrip: {
    maxHeight: 44,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
    backgroundColor: Colors.bgElevated,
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
  emptyWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 10,
  },
  emptyTitle: {
    fontSize: 18,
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
    maxWidth: '84%',
    padding: 12,
    gap: 5,
  },
  userBubble: {
    backgroundColor: '#131D27',
  },
  assistantBubble: {
    backgroundColor: '#0E171E',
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
    fontSize: 13,
    color: Colors.textPrimary,
    lineHeight: 19,
  },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
    padding: 12,
    borderTopWidth: 1,
    borderTopColor: Colors.borderSubtle,
    backgroundColor: Colors.bgElevated,
  },
  composerInput: {
    flex: 1,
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
});

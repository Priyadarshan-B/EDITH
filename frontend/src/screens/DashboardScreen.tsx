import React, {useMemo, useState} from 'react';
import {
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  Activity,
  CheckSquare,
  ChevronDown,
  Clock,
  Database,
  FolderGit2,
  Layers,
  Mic,
  MoreHorizontal,
  Pause,
  Play,
  Plug,
  Search,
  SlidersHorizontal,
  X,
  Zap,
} from 'lucide-react-native';
import {Colors, Radii, Typography} from '../theme/tokens';
import {useResponsiveLayout} from '../theme/styles';
import {api} from '../api/client';
import {wsClient} from '../api/ws';
import {queryKeys} from '../api/queryClient';
import {useVoiceStore} from '../stores/voiceStore';
import {useSystemStore} from '../stores/systemStore';
import {GlassCard} from '../components/ui/GlassCard';
import {StatusBadge} from '../components/ui/StatusBadge';
import {ParticleOrb} from '../components/ui/ParticleOrb';
import {SegmentedMeter} from '../components/ui/SegmentedMeter';
import {RadialGauge} from '../components/ui/RadialGauge';
import {LiveWaveform} from '../components/ui/LiveWaveform';
import {BuilderSubTab, ConsumptionSubTab, NavSection} from '../types';
import {LifeOverview} from '../components/dashboard/LifeOverview';
import type {LifeTab} from './LifeScreen';
import {useSystemStore as useOperatorStore} from '../stores/systemStore';

interface DashboardScreenProps {
  onNavigate: (
    section: NavSection,
    subTab?: BuilderSubTab | ConsumptionSubTab | LifeTab,
  ) => void;
}

function greeting(name: string): string {
  const h = new Date().getHours();
  const part = h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  const n = (name || 'Boss').trim();
  return `${part}, ${n.charAt(0).toUpperCase()}${n.slice(1).toLowerCase()}`;
}

export const DashboardScreen: React.FC<DashboardScreenProps> = ({onNavigate}) => {
  const {isMobile} = useResponsiveLayout();
  const operatorName = useOperatorStore(s => s.operatorName);
  const qc = useQueryClient();
  const [range, setRange] = useState<'today' | '7d' | '30d'>('today');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [corePaused, setCorePaused] = useState(false);
  const [selectedAgent, setSelectedAgent] = useState<any | null>(null);

  const voiceState = useVoiceStore(s => s.state);
  const wakeWordEnabled = useVoiceStore(s => s.wakeWordEnabled);
  const setWakeWordEnabled = useVoiceStore(s => s.setWakeWordEnabled);
  const cpuPercent = useSystemStore(s => s.cpuPercent);
  const ramPercent = useSystemStore(s => s.ramPercent);
  const isConnected = useSystemStore(s => s.isConnected);

  const {
    data: overview,
    isRefetching,
    refetch,
  } = useQuery({
    queryKey: queryKeys.dashboard(range),
    queryFn: () => api.getDashboardOverview(range),
    enabled: isConnected,
    refetchInterval: 15_000,
  });

  const {data: tasks = []} = useQuery({
    queryKey: queryKeys.tasks(),
    queryFn: () => api.getTasks(),
    enabled: isConnected,
  });

  const {data: wsData} = useQuery({
    queryKey: queryKeys.workspaces,
    queryFn: () => api.getWorkspaces(),
    enabled: isConnected,
  });

  const {data: dbInfo} = useQuery({
    queryKey: queryKeys.databaseInfo,
    queryFn: () => api.getDatabaseInfo(),
    enabled: isConnected,
  });

  const toggleTask = useMutation({
    mutationFn: ({id, status}: {id: string; status: string}) =>
      api.updateTask(id, {
        status: status === 'completed' ? 'pending' : 'completed',
      }),
    onSuccess: () => {
      qc.invalidateQueries({queryKey: queryKeys.tasks()});
      qc.invalidateQueries({queryKey: queryKeys.dashboard(range)});
    },
  });

  const activeCore = overview?.active_core;
  const subsystems = overview?.subsystems || [
    {
      id: 'voice',
      name: 'Voice Engine Worker',
      status: 'IDLED' as const,
      description: 'Wake-word, Silero VAD, Whisper STT & neural TTS pipeline',
    },
    {
      id: 'mcp',
      name: 'MCP Tool Bridge',
      status: 'IDLED' as const,
      description: 'Model Context Protocol local & external tool servers',
    },
  ];

  const healthRows = useMemo(() => {
    const base = overview?.agent_health || [];
    if (!searchQuery.trim()) return base;
    const q = searchQuery.toLowerCase();
    return base.filter(r => r.agent.toLowerCase().includes(q));
  }, [overview?.agent_health, searchQuery]);

  const pendingTasks = useMemo(
    () => tasks.filter(t => t.status !== 'completed' && t.status !== 'cancelled'),
    [tasks],
  );

  const cycleRange = () => {
    setRange(prev => (prev === 'today' ? '7d' : prev === '7d' ? '30d' : 'today'));
  };

  const handleToggleCorePause = () => {
    const nextPaused = !corePaused;
    setCorePaused(nextPaused);
    setWakeWordEnabled(!nextPaused);
    wsClient.send('SET_WAKE_WORD_ENABLED', {enabled: !nextPaused});
  };

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          refreshing={isRefetching}
          onRefresh={refetch}
          tintColor={Colors.teal}
        />
      }>
      {/* Greeting + today's life overview (money, habits, tasks, goals, timeline, PC health) */}
      <View style={{gap: 2}}>
        <Text style={[Typography.h1, {fontSize: isMobile ? 22 : 26}]}>{greeting(operatorName)}</Text>
        <Text style={styles.headerDate}>
          {new Date().toLocaleDateString([], {weekday: 'long', day: 'numeric', month: 'long'})}
        </Text>
      </View>
      <LifeOverview go={tab => onNavigate('life', tab)} />

      {/* Header Row */}
      <View style={styles.headerRow}>
        <Text style={[Typography.h2, {flexShrink: 1}]}>AI core & agents</Text>
        <View style={styles.headerTools}>
          {searchOpen && (
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Filter..."
              placeholderTextColor={Colors.textDim}
              style={[styles.searchInput, isMobile && {width: 120}]}
            />
          )}
          <Pressable
            onPress={() => setSearchOpen(s => !s)}
            style={styles.toolIconBtn}>
            <Search size={16} color={Colors.textSecondary} />
          </Pressable>
          <Pressable onPress={cycleRange} style={styles.toolIconBtn}>
            <SlidersHorizontal size={16} color={Colors.textSecondary} />
          </Pressable>
        </View>
      </View>

      {/* Quick Access Strip: Tasks, Projects, DB */}
      <View style={[styles.quickStrip, styles.quickStripWrap]}>
        <Pressable
          onPress={() => onNavigate('builder', 'productivity')}
          style={styles.quickAccessChip}>
          <CheckSquare size={14} color={Colors.teal} />
          <Text style={styles.quickAccessTitle}>Tasks</Text>
          <Text style={styles.quickAccessBadge}>{pendingTasks.length}</Text>
        </Pressable>

        <Pressable
          onPress={() => onNavigate('builder', 'workspaces')}
          style={styles.quickAccessChip}>
          <FolderGit2 size={14} color={Colors.cyan} />
          <Text style={styles.quickAccessTitle}>
            Project: {wsData?.active_workspace?.name || 'EDITH'}
          </Text>
        </Pressable>

        <Pressable
          onPress={() => onNavigate('consumption', 'database')}
          style={styles.quickAccessChip}>
          <Database size={14} color={Colors.lime} />
          <Text style={styles.quickAccessTitle}>
            DB ({dbInfo?.tables?.length ?? 0} tables • {dbInfo?.size_kb ?? 0} KB)
          </Text>
        </Pressable>
      </View>

      {/* Featured Active Core Card */}
      <GlassCard variant="featured" style={styles.featuredCard}>
        <View style={styles.cardTopBar}>
          <StatusBadge
            status={corePaused ? 'IDLED' : activeCore?.status || 'RUNNING'}
          />
          <View style={styles.reqChip}>
            <Zap size={12} color={Colors.textMuted} />
            <Text style={styles.reqChipText}>
              {activeCore?.requests ?? 0} ops
            </Text>
          </View>
        </View>

        <View
          style={[styles.featuredBody, isMobile && styles.featuredBodyMobile]}>
          <View style={styles.orbColumn}>
            <ParticleOrb
              size={isMobile ? 124 : 164}
              variant={
                corePaused
                  ? 'idle'
                  : voiceState === 'speaking' || voiceState === 'listening'
                    ? voiceState
                    : 'active'
              }
              reactiveAudio
            />
          </View>

          <View style={styles.metricsColumn}>
            <Text style={styles.agentTitle}>
              {activeCore?.name || 'EDITH Neural Orchestrator'}
            </Text>
            <Text style={styles.modelSub}>
              {activeCore?.model || 'model not loaded'} • CPU {Math.round(cpuPercent)}% • RAM{' '}
              {Math.round(ramPercent)}%
            </Text>

            <View style={[styles.kpiRow, isMobile && {gap: 18}]}>
              <View style={styles.kpiBlock}>
                <View style={styles.kpiMeterRow}>
                  <SegmentedMeter
                    percent={activeCore?.success_rate ?? 0}
                    activeColor={Colors.cyan}
                  />
                  <View>
                    <Text style={[Typography.kpiLarge, isMobile && {fontSize: 28}]}>
                      {activeCore?.success_rate != null ? `${Math.round(activeCore.success_rate)}%` : '—'}
                    </Text>
                    <View style={styles.kpiSubRow}>
                      <Text style={styles.kpiSubLabel}>Success rate</Text>
                      {activeCore?.success_delta ? (
                        <Text style={styles.kpiDelta}>{activeCore.success_delta}</Text>
                      ) : null}
                    </View>
                  </View>
                </View>
              </View>

              <View style={styles.kpiBlock}>
                <View style={styles.kpiMeterRow}>
                  <SegmentedMeter
                    percent={Math.max(
                      15,
                      activeCore?.avg_response_sec != null ? 100 - activeCore.avg_response_sec * 12 : 0,
                    )}
                    activeColor={Colors.teal}
                  />
                  <View>
                    <Text
                      style={[Typography.kpiNeutral, isMobile && {fontSize: 28}]}>
                      {activeCore?.avg_response_sec != null ? `${activeCore.avg_response_sec.toFixed(1)}s` : '—'}
                    </Text>
                    <Text style={styles.kpiSubLabel}>Response time</Text>
                  </View>
                </View>
              </View>
            </View>

            <View
              style={[
                styles.tokenStrip,
                isMobile && {gap: 10},
              ]}>
              <View style={styles.tokenChip}>
                <Text style={styles.tokenChipLabel}>Tokens today</Text>
                <Text style={styles.tokenChipValue}>
                  {(overview?.usage?.tokens_today ?? 0).toLocaleString()} •{' '}
                  {overview?.usage?.messages_today ?? 0} msgs
                </Text>
              </View>
              <View style={styles.tokenChip}>
                <Text style={styles.tokenChipLabel}>Avg / msg</Text>
                <Text style={styles.tokenChipValue}>
                  {overview?.usage?.avg_tokens_per_msg ?? 0} tok
                </Text>
              </View>
              <View style={styles.tokenChip}>
                <Text style={styles.tokenChipLabel}>Routing split</Text>
                <Text style={styles.tokenChipValue}>
                  {overview?.usage?.local_messages ?? 0} local •{' '}
                  {overview?.usage?.cloud_messages ?? 0} cloud
                </Text>
              </View>
            </View>

            <View
              style={[
                styles.descLiveRow,
                isMobile && {flexDirection: 'column', alignItems: 'flex-start'},
              ]}>
              <Text numberOfLines={2} style={[styles.descText, {minWidth: 0}]}>
                {activeCore?.description ||
                  'Local-first LLM routing, vector memory & verified automation.'}
              </Text>
              <View style={styles.liveWrap}>
                <LiveWaveform active={!corePaused} reactiveAudio />
                <StatusBadge status="LIVE" />
              </View>
            </View>
          </View>
        </View>

        {/* Bottom Control Footer */}
        <View style={styles.featuredFooter}>
          <Pressable onPress={handleToggleCorePause} style={styles.pauseBtn}>
            {corePaused ? (
              <Play size={13} color={Colors.teal} />
            ) : (
              <Pause size={13} color={Colors.textSecondary} />
            )}
            <Text style={styles.pauseText}>
              {corePaused ? 'Resume' : 'Pause'}
            </Text>
          </Pressable>

          <View style={styles.footerRightIcons}>
            <Pressable
              onPress={() => onNavigate('agents')}
              style={styles.smallIconBtn}>
              <Layers size={14} color={Colors.textSecondary} />
            </Pressable>
            <Pressable
              onPress={() => onNavigate('consumption', 'system')}
              style={styles.smallIconBtn}>
              <MoreHorizontal size={14} color={Colors.textSecondary} />
            </Pressable>
          </View>
        </View>
      </GlassCard>

      {/* Active Tasks Interactive Card */}
      <GlassCard delay={40} style={styles.tasksCard}>
        <View style={styles.cardTopBar}>
          <View style={styles.titleRow}>
            <CheckSquare size={15} color={Colors.teal} />
            <Text style={Typography.h2}>
              Tasks Queue ({pendingTasks.length} pending)
            </Text>
          </View>
          <Pressable
            onPress={() => onNavigate('builder', 'productivity')}
            style={styles.rangePill}>
            <Text style={styles.rangePillText}>Manage All</Text>
          </Pressable>
        </View>

        {pendingTasks.length === 0 ? (
          <Text style={styles.emptyHint}>
            No pending tasks. Tap Manage All to create tasks & reminders.
          </Text>
        ) : (
          pendingTasks.slice(0, 3).map(task => (
            <View key={task.id} style={styles.taskPreviewRow}>
              <Pressable
                onPress={() =>
                  toggleTask.mutate({id: task.id, status: task.status})
                }
                style={styles.checkbox}
              />
              <View style={{flex: 1, minWidth: 0}}>
                <Text numberOfLines={1} style={styles.taskPreviewTitle}>
                  {task.title}
                </Text>
                <Text style={styles.taskPreviewMeta}>
                  {task.priority.toUpperCase()} • {task.status}
                </Text>
              </View>
            </View>
          ))
        )}
      </GlassCard>

      {/* Secondary Subsystem Status Cards */}
      <View style={[styles.subGrid, isMobile && styles.subGridMobile]}>
        {subsystems.map((sub, idx) => {
          const isFailed = sub.status === 'FAILED';
          return (
            <GlassCard
              key={sub.id}
              delay={60 * (idx + 1)}
              variant={isFailed ? 'danger' : 'default'}
              style={styles.subCard}>
              <StatusBadge status={sub.status} />
              <Pressable
                onPress={() =>
                  onNavigate(
                    sub.id === 'mcp' ? 'builder' : 'agents',
                    sub.id === 'mcp' ? 'mcp' : undefined,
                  )
                }
                style={styles.subCardBody}>
                <View
                  style={[
                    styles.subMedallion,
                    isFailed
                      ? styles.subMedallionFailed
                      : sub.status === 'RUNNING'
                        ? styles.subMedallionActive
                        : styles.subMedallionIdle,
                  ]}>
                  {sub.id === 'voice' ? (
                    <Mic
                      size={28}
                      color={
                        isFailed
                          ? Colors.red
                          : sub.status === 'RUNNING'
                            ? Colors.cyan
                            : Colors.textSecondary
                      }
                    />
                  ) : (
                    <Plug
                      size={28}
                      color={
                        isFailed
                          ? Colors.red
                          : sub.status === 'RUNNING'
                            ? Colors.cyan
                            : Colors.textSecondary
                      }
                    />
                  )}
                </View>
                <View style={styles.subCardTextCol}>
                  <Text style={styles.subCardTitle}>{sub.name}</Text>
                  <Text numberOfLines={3} style={styles.subCardDesc}>
                    {sub.description}
                  </Text>
                </View>
              </Pressable>
              <View style={styles.subCardFooter}>
                <Pressable
                  onPress={() => {
                    if (sub.id === 'voice') {
                      const next = !wakeWordEnabled;
                      setWakeWordEnabled(next);
                      wsClient.send('SET_WAKE_WORD_ENABLED', {enabled: next});
                    } else {
                      onNavigate('builder', 'mcp');
                    }
                  }}
                  style={styles.smallIconBtn}>
                  {sub.id === 'voice' && !wakeWordEnabled ? (
                    <Play size={12} color={Colors.teal} />
                  ) : (
                    <Pause size={12} color={Colors.textMuted} />
                  )}
                </Pressable>
                <View style={styles.footerRightIcons}>
                  <Pressable
                    onPress={() =>
                      onNavigate(
                        sub.id === 'mcp' ? 'builder' : 'agents',
                        sub.id === 'mcp' ? 'mcp' : undefined,
                      )
                    }
                    style={styles.smallIconBtn}>
                    <Layers size={13} color={Colors.textMuted} />
                  </Pressable>
                  <Pressable
                    onPress={() =>
                      onNavigate('consumption', 'system')
                    }
                    style={styles.smallIconBtn}>
                    <MoreHorizontal size={13} color={Colors.textMuted} />
                  </Pressable>
                </View>
              </View>
            </GlassCard>
          );
        })}
      </View>

      {/* Agents Health Status Table */}
      <View style={styles.tableSection}>
        <View style={styles.tableHeaderRow}>
          <Text style={Typography.h2}>Agents Health Status</Text>
          <Pressable onPress={cycleRange} style={styles.rangePill}>
            <Text style={styles.rangePillText}>
              {range === 'today'
                ? 'Today'
                : range === '7d'
                  ? 'Last 7d'
                  : 'Last 30d'}
            </Text>
            <ChevronDown size={13} color={Colors.textSecondary} />
          </Pressable>
        </View>

        <GlassCard delay={160} style={styles.tableCard}>
          <View style={styles.tableColsHeader}>
            <Text style={[styles.colHead, {flex: 1, minWidth: 0}]}>AGENT</Text>
            <Text style={[styles.colHead, {width: 56, textAlign: 'center'}]}>
              SUCCESS
            </Text>
            {!isMobile && (
              <Text style={[styles.colHead, {width: 80, textAlign: 'center'}]}>
                REQUESTS
              </Text>
            )}
            {!isMobile && (
              <Text style={[styles.colHead, {width: 76, textAlign: 'center'}]}>
                RESPONSE
              </Text>
            )}
            {!isMobile && (
              <Text style={[styles.colHead, {width: 62, textAlign: 'center'}]}>
                COST
              </Text>
            )}
            <View style={{width: 64}} />
          </View>

          {healthRows.map((row, idx) => (
            <View
              key={row.id}
              style={[
                styles.tableRow,
                idx === healthRows.length - 1 && {borderBottomWidth: 0},
              ]}>
              <View style={[styles.agentCell, {flex: 1, minWidth: 0}]}>
                <Activity
                  size={13}
                  color={
                    row.status === 'RUNNING' ? Colors.teal : Colors.textMuted
                  }
                />
                <View style={{flex: 1, minWidth: 0}}>
                  <Text numberOfLines={1} style={styles.agentCellText}>
                    {row.agent}
                  </Text>
                  {isMobile && (
                    <Text style={styles.mobileRowSub}>
                      {row.requests} req • {row.response_sec != null ? `${row.response_sec.toFixed(1)}s` : '—'}
                    </Text>
                  )}
                </View>
              </View>

              <View style={{width: 56, alignItems: 'center'}}>
                <RadialGauge
                  percent={row.success_rate ?? 0}
                  size={38}
                  color={(row.success_rate ?? 0) >= 70 ? Colors.teal : Colors.amber}
                />
              </View>

              {!isMobile && (
                <View style={[styles.metricCell, {width: 80}]}>
                  <Zap size={12} color={Colors.textMuted} />
                  <Text style={styles.metricCellText}>{row.requests}</Text>
                </View>
              )}

              {!isMobile && (
                <View style={[styles.metricCell, {width: 76}]}>
                  <Clock size={12} color={Colors.textMuted} />
                  <Text style={styles.metricCellText}>
                    {row.response_sec != null ? `${row.response_sec.toFixed(1)}s` : '—'}
                  </Text>
                </View>
              )}

              {!isMobile && (
                <View style={[styles.metricCell, {width: 62}]}>
                  <Text style={styles.metricCellText}>
                    ${row.cost.toFixed(2)}
                  </Text>
                </View>
              )}

              <Pressable
                onPress={() => setSelectedAgent(row)}
                style={styles.detailsBtn}>
                <Text style={styles.detailsBtnText}>Details</Text>
              </Pressable>
            </View>
          ))}
        </GlassCard>
      </View>

      {/* Agent Detail Modal */}
      <Modal
        visible={Boolean(selectedAgent)}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedAgent(null)}>
        <View style={styles.modalOverlay}>
          <GlassCard variant="featured" style={styles.modalCard}>
            <View style={styles.cardTopBar}>
              <Text style={Typography.h2}>{selectedAgent?.agent}</Text>
              <Pressable
                onPress={() => setSelectedAgent(null)}
                style={{padding: 4}}>
                <X size={16} color={Colors.textSecondary} />
              </Pressable>
            </View>
            {selectedAgent && (
              <>
                <StatusBadge status={selectedAgent.status} />
                <Text style={styles.descText}>
                  Success Rate: {selectedAgent.success_rate != null ? `${selectedAgent.success_rate}%` : 'not measured yet'}{'\n'}
                  Total Requests: {selectedAgent.requests}{'\n'}
                  Avg Response Time: {selectedAgent.response_sec != null ? `${selectedAgent.response_sec}s` : 'not measured yet'}{'\n'}
                  Estimated Cost: ${selectedAgent.cost.toFixed(2)}
                </Text>
                <Pressable
                  onPress={() => {
                    const id = selectedAgent.id;
                    setSelectedAgent(null);
                    if (id === 'scheduler') {
                      onNavigate('builder', 'productivity');
                    } else if (id === 'llm-core') {
                      onNavigate('agents');
                    } else {
                      onNavigate('consumption', 'system');
                    }
                  }}
                  style={styles.modalActionBtn}>
                  <Text style={styles.modalActionText}>Open Subsystem View</Text>
                </Pressable>
              </>
            )}
          </GlassCard>
        </View>
      </Modal>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: Colors.bgBase,
  },
  content: {
    padding: 16,
    gap: 14,
    paddingBottom: 28,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  headerTools: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchInput: {
    width: 170,
    height: 32,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    borderRadius: Radii.sm,
    paddingHorizontal: 10,
    color: Colors.textPrimary,
    fontSize: 12,
  },
  toolIconBtn: {
    width: 32,
    height: 32,
    borderRadius: Radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  quickStripWrap: {
    flexWrap: 'wrap',
  },
  quickStrip: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 2,
  },
  quickAccessChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: Radii.md,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  quickAccessTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  quickAccessBadge: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.bgBase,
    backgroundColor: Colors.teal,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: Radii.full,
  },
  featuredCard: {
    padding: 16,
    gap: 14,
  },
  cardTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  reqChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  reqChipText: {
    fontSize: 12,
    color: Colors.textSecondary,
    fontWeight: '500',
  },
  featuredBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 18,
  },
  featuredBodyMobile: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 12,
  },
  orbColumn: {
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  metricsColumn: {
    flex: 1,
    gap: 10,
    width: '100%',
  },
  agentTitle: {
    fontSize: 16.5,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  modelSub: {
    fontSize: 11.5,
    color: Colors.textMuted,
    marginTop: -6,
  },
  kpiRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 28,
    flexWrap: 'wrap',
  },
  kpiBlock: {
    gap: 4,
  },
  kpiMeterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  kpiSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  kpiSubLabel: {
    fontSize: 11,
    color: Colors.textMuted,
  },
  kpiDelta: {
    fontSize: 11,
    color: Colors.textPrimary,
    fontWeight: '600',
  },
  tokenStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    paddingTop: 4,
  },
  tokenChip: {
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    borderRadius: Radii.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 2,
  },
  tokenChipLabel: {
    fontSize: 10,
    color: Colors.textMuted,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  tokenChipValue: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  descLiveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingTop: 4,
  },
  descText: {
    flex: 1,
    fontSize: 12,
    color: Colors.textSecondary,
    lineHeight: 17,
  },
  liveWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  featuredFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: Colors.borderSubtle,
    paddingTop: 10,
  },
  pauseBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },
  pauseText: {
    fontSize: 12.5,
    color: Colors.textSecondary,
    fontWeight: '500',
  },
  footerRightIcons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  smallIconBtn: {
    padding: 4,
  },
  tasksCard: {
    padding: 14,
    gap: 10,
  },
  emptyHint: {
    fontSize: 12,
    color: Colors.textMuted,
  },
  taskPreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
    borderTopWidth: 1,
    borderTopColor: Colors.borderSubtle,
  },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: Colors.teal,
  },
  taskPreviewTitle: {
    fontSize: 13,
    fontWeight: '500',
    color: Colors.textPrimary,
  },
  taskPreviewMeta: {
    fontSize: 10.5,
    color: Colors.textMuted,
  },
  subGrid: {
    flexDirection: 'row',
    gap: 14,
  },
  subGridMobile: {
    flexDirection: 'column',
  },
  subCard: {
    flex: 1,
    padding: 14,
    gap: 10,
  },
  subCardBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  subMedallion: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    backgroundColor: Colors.bgBase,
  },
  subMedallionActive: {
    borderColor: Colors.borderActive,
    backgroundColor: Colors.tealGlow,
  },
  subMedallionIdle: {
    borderColor: Colors.borderSubtle,
    backgroundColor: Colors.skyDim,
  },
  subMedallionFailed: {
    borderColor: Colors.borderDanger,
    backgroundColor: Colors.redDim,
  },
  subCardTextCol: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  subCardTitle: {
    fontSize: 13.5,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  subCardDesc: {
    fontSize: 12,
    color: Colors.textSecondary,
    lineHeight: 17,
  },
  subCardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: Colors.borderSubtle,
    paddingTop: 8,
  },
  tableSection: {
    gap: 10,
    marginTop: 4,
  },
  tableHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rangePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radii.sm,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  rangePillText: {
    fontSize: 11.5,
    color: Colors.textSecondary,
    fontWeight: '600',
  },
  tableCard: {
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  tableColsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
    gap: 6,
  },
  colHead: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: Colors.textMuted,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
    gap: 6,
  },
  agentCell: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  agentCellText: {
    fontSize: 12.5,
    fontWeight: '500',
    color: Colors.textPrimary,
  },
  mobileRowSub: {
    fontSize: 10.5,
    color: Colors.textMuted,
    marginTop: 2,
  },
  metricCell: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  metricCellText: {
    fontSize: 12,
    color: Colors.textSecondary,
    fontWeight: '500',
  },
  detailsBtn: {
    width: 64,
    flexShrink: 0,
    paddingVertical: 6,
    borderRadius: Radii.sm,
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    alignItems: 'center',
  },
  detailsBtnText: {
    fontSize: 11,
    color: Colors.textSecondary,
    fontWeight: '600',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: Colors.bgOverlay,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 400,
    padding: 18,
    gap: 12,
  },
  modalActionBtn: {
    marginTop: 4,
    paddingVertical: 10,
    borderRadius: Radii.md,
    backgroundColor: Colors.teal,
    alignItems: 'center',
  },
  modalActionText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textOnAccent,
  },
  headerDate: {
    fontSize: 12.5,
    color: Colors.textMuted,
    letterSpacing: 0.2,
  },
});

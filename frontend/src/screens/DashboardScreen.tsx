import React, {useMemo, useState} from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {useQuery} from '@tanstack/react-query';
import {
  Activity,
  ChevronDown,
  Clock,
  Layers,
  MoreHorizontal,
  Pause,
  Play,
  Search,
  SlidersHorizontal,
  Zap,
} from 'lucide-react-native';
import {Colors, Radii, Typography} from '../theme/tokens';
import {useResponsiveLayout} from '../theme/styles';
import {api} from '../api/client';
import {queryKeys} from '../api/queryClient';
import {useVoiceStore} from '../stores/voiceStore';
import {useSystemStore} from '../stores/systemStore';
import {GlassCard} from '../components/ui/GlassCard';
import {StatusBadge} from '../components/ui/StatusBadge';
import {ParticleOrb} from '../components/ui/ParticleOrb';
import {SegmentedMeter} from '../components/ui/SegmentedMeter';
import {RadialGauge} from '../components/ui/RadialGauge';
import {LiveWaveform} from '../components/ui/LiveWaveform';
import {NavSection} from '../types';

interface DashboardScreenProps {
  onNavigate: (section: NavSection) => void;
}

export const DashboardScreen: React.FC<DashboardScreenProps> = ({onNavigate}) => {
  const {isMobile} = useResponsiveLayout();
  const [range, setRange] = useState<'today' | '7d' | '30d'>('today');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [corePaused, setCorePaused] = useState(false);
  const {audioLevel, state: voiceState} = useVoiceStore();
  const {cpuPercent, ramPercent} = useSystemStore();

  const {
    data: overview,
    isRefetching,
    refetch,
  } = useQuery({
    queryKey: queryKeys.dashboard(range),
    queryFn: () => api.getDashboardOverview(range),
    refetchInterval: 15_000,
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

  const cycleRange = () => {
    setRange(prev => (prev === 'today' ? '7d' : prev === '7d' ? '30d' : 'today'));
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
      {/* Header Row */}
      <View style={styles.headerRow}>
        <Text style={Typography.h1}>Active agents</Text>
        <View style={styles.headerTools}>
          {searchOpen && (
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Filter agents..."
              placeholderTextColor={Colors.textDim}
              style={styles.searchInput}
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

      {/* Featured Active Core Card */}
      <GlassCard variant="featured" style={styles.featuredCard}>
        <View style={styles.cardTopBar}>
          <StatusBadge status={corePaused ? 'IDLED' : activeCore?.status || 'RUNNING'} />
          <View style={styles.reqChip}>
            <Zap size={12} color={Colors.textMuted} />
            <Text style={styles.reqChipText}>
              {activeCore?.requests ?? 0} ops
            </Text>
          </View>
        </View>

        <View style={[styles.featuredBody, isMobile && styles.featuredBodyMobile]}>
          <View style={styles.orbColumn}>
            <ParticleOrb
              size={isMobile ? 132 : 164}
              variant={
                corePaused
                  ? 'idle'
                  : voiceState === 'speaking' || voiceState === 'listening'
                    ? voiceState
                    : 'active'
              }
              audioLevel={audioLevel}
            />
          </View>

          <View style={styles.metricsColumn}>
            <Text style={styles.agentTitle}>
              {activeCore?.name || 'EDITH Neural Orchestrator'}
            </Text>
            <Text style={styles.modelSub}>
              {activeCore?.model || 'gemma4:e2b'} • CPU {Math.round(cpuPercent)}% • RAM {Math.round(ramPercent)}%
            </Text>

            <View style={styles.kpiRow}>
              <View style={styles.kpiBlock}>
                <View style={styles.kpiMeterRow}>
                  <SegmentedMeter
                    percent={activeCore?.success_rate ?? 98}
                    activeColor={Colors.cyan}
                  />
                  <View>
                    <Text style={Typography.kpiLarge}>
                      {Math.round(activeCore?.success_rate ?? 98)}%
                    </Text>
                    <View style={styles.kpiSubRow}>
                      <Text style={styles.kpiSubLabel}>Success rate</Text>
                      <Text style={styles.kpiDelta}>
                        {activeCore?.success_delta || '+2.5'}
                      </Text>
                    </View>
                  </View>
                </View>
              </View>

              <View style={styles.kpiBlock}>
                <View style={styles.kpiMeterRow}>
                  <SegmentedMeter
                    percent={Math.max(
                      15,
                      100 - (activeCore?.avg_response_sec ?? 1.2) * 12,
                    )}
                    activeColor={Colors.teal}
                  />
                  <View>
                    <Text style={Typography.kpiNeutral}>
                      {(activeCore?.avg_response_sec ?? 1.2).toFixed(1)}s
                    </Text>
                    <Text style={styles.kpiSubLabel}>Response time</Text>
                  </View>
                </View>
              </View>
            </View>

            <View style={styles.descLiveRow}>
              <Text numberOfLines={2} style={styles.descText}>
                {activeCore?.description ||
                  'Local-first LLM routing, vector memory & verified automation.'}
              </Text>
              <View style={styles.liveWrap}>
                <LiveWaveform active={!corePaused} audioLevel={audioLevel} />
                <StatusBadge status="LIVE" />
              </View>
            </View>
          </View>
        </View>

        {/* Bottom Control Footer */}
        <View style={styles.featuredFooter}>
          <Pressable
            onPress={() => setCorePaused(p => !p)}
            style={styles.pauseBtn}>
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
              onPress={() => onNavigate('consumption')}
              style={styles.smallIconBtn}>
              <MoreHorizontal size={14} color={Colors.textSecondary} />
            </Pressable>
          </View>
        </View>
      </GlassCard>

      {/* Secondary Subsystem Status Cards (2-column grid on wide screens) */}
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
              <View style={styles.subCardBody}>
                <ParticleOrb
                  size={86}
                  variant={
                    isFailed
                      ? 'failed'
                      : sub.status === 'RUNNING'
                        ? 'active'
                        : 'idle'
                  }
                />
                <View style={styles.subCardTextCol}>
                  <Text style={styles.subCardTitle}>{sub.name}</Text>
                  <Text numberOfLines={3} style={styles.subCardDesc}>
                    {sub.description}
                  </Text>
                </View>
              </View>
              <View style={styles.subCardFooter}>
                <Pressable
                  onPress={() =>
                    onNavigate(sub.id === 'mcp' ? 'builder' : 'agents')
                  }
                  style={styles.smallIconBtn}>
                  <Pause size={12} color={Colors.textMuted} />
                </Pressable>
                <View style={styles.footerRightIcons}>
                  <Pressable
                    onPress={() =>
                      onNavigate(sub.id === 'mcp' ? 'builder' : 'agents')
                    }
                    style={styles.smallIconBtn}>
                    <Layers size={13} color={Colors.textMuted} />
                  </Pressable>
                  <Pressable
                    onPress={() => onNavigate('consumption')}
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
              {range === 'today' ? 'Today' : range === '7d' ? 'Last 7d' : 'Last 30d'}
            </Text>
            <ChevronDown size={13} color={Colors.textSecondary} />
          </Pressable>
        </View>

        <GlassCard delay={160} style={styles.tableCard}>
          <View style={styles.tableColsHeader}>
            <Text style={[styles.colHead, {flex: 2}]}>AGENT</Text>
            <Text style={[styles.colHead, {width: 64, textAlign: 'center'}]}>
              SUCCESS
            </Text>
            {!isMobile && (
              <Text style={[styles.colHead, {width: 82, textAlign: 'center'}]}>
                REQUESTS
              </Text>
            )}
            <Text style={[styles.colHead, {width: 78, textAlign: 'center'}]}>
              RESPONSE
            </Text>
            {!isMobile && (
              <Text style={[styles.colHead, {width: 66, textAlign: 'center'}]}>
                COST
              </Text>
            )}
            <View style={{width: 68}} />
          </View>

          {healthRows.map((row, idx) => (
            <View
              key={row.id}
              style={[
                styles.tableRow,
                idx === healthRows.length - 1 && {borderBottomWidth: 0},
              ]}>
              <View style={[styles.agentCell, {flex: 2}]}>
                <Activity
                  size={13}
                  color={row.status === 'RUNNING' ? Colors.teal : Colors.textMuted}
                />
                <Text numberOfLines={1} style={styles.agentCellText}>
                  {row.agent}
                </Text>
              </View>

              <View style={{width: 64, alignItems: 'center'}}>
                <RadialGauge
                  percent={row.success_rate}
                  size={40}
                  color={row.success_rate >= 70 ? Colors.teal : Colors.amber}
                />
              </View>

              {!isMobile && (
                <View style={[styles.metricCell, {width: 82}]}>
                  <Zap size={12} color={Colors.textMuted} />
                  <Text style={styles.metricCellText}>{row.requests}</Text>
                </View>
              )}

              <View style={[styles.metricCell, {width: 78}]}>
                <Clock size={12} color={Colors.textMuted} />
                <Text style={styles.metricCellText}>
                  {row.response_sec.toFixed(1)}s
                </Text>
              </View>

              {!isMobile && (
                <View style={[styles.metricCell, {width: 66}]}>
                  <Text style={styles.metricCellText}>
                    ${row.cost.toFixed(2)}
                  </Text>
                </View>
              )}

              <Pressable
                onPress={() => onNavigate('consumption')}
                style={styles.detailsBtn}>
                <Text style={styles.detailsBtnText}>Details</Text>
              </Pressable>
            </View>
          ))}
        </GlassCard>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: Colors.bgBase,
  },
  content: {
    padding: 18,
    gap: 16,
    paddingBottom: 32,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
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
  featuredCard: {
    padding: 16,
    gap: 14,
  },
  cardTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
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
    gap: 20,
  },
  featuredBodyMobile: {
    flexDirection: 'column',
    alignItems: 'flex-start',
  },
  orbColumn: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  metricsColumn: {
    flex: 1,
    gap: 12,
    width: '100%',
  },
  agentTitle: {
    fontSize: 17,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  modelSub: {
    fontSize: 11.5,
    color: Colors.textMuted,
    marginTop: -8,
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
  descLiveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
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
    gap: 14,
  },
  subCardTextCol: {
    flex: 1,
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
    fontSize: 12,
    color: Colors.textSecondary,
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
    borderBottomColor: 'rgba(27, 37, 49, 0.55)',
  },
  agentCell: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingRight: 8,
  },
  agentCellText: {
    fontSize: 13,
    fontWeight: '500',
    color: Colors.textPrimary,
  },
  metricCell: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  metricCellText: {
    fontSize: 12.5,
    color: Colors.textSecondary,
    fontWeight: '500',
  },
  detailsBtn: {
    width: 68,
    paddingVertical: 5,
    borderRadius: Radii.sm,
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    alignItems: 'center',
  },
  detailsBtnText: {
    fontSize: 11.5,
    color: Colors.textSecondary,
    fontWeight: '500',
  },
});

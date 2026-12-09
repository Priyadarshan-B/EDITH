import React from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  ArrowDownRight,
  ArrowUpRight,
  Download,
  FileText,
  Gauge,
  GitBranch,
  Zap,
} from 'lucide-react-native';
import {Colors, Radii, Typography} from '../../theme/tokens';
import {DashboardOverview, ReasoningTraceItem} from '../../types';
import {SteppedUsageChart} from '../ui/SteppedUsageChart';

interface RightInspectorPanelProps {
  overview?: DashboardOverview;
  liveTrace: ReasoningTraceItem[];
  onExportMemory?: () => void;
  onNavigateMemory?: () => void;
  onCycleRange?: () => void;
  panelWidth?: number;
}

export const RightInspectorPanel: React.FC<RightInspectorPanelProps> = ({
  overview,
  liveTrace,
  onExportMemory,
  onNavigateMemory,
  onCycleRange,
  panelWidth = 310,
}) => {
  const usage = overview?.usage;
  const traceItems =
    liveTrace.length > 0 ? liveTrace : overview?.reasoning_trace || [];
  const memory = overview?.memory_snapshot;

  return (
    <View style={[styles.container, {width: panelWidth, flexGrow: 0, flexShrink: 0}]}>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}>
      {/* 1. Usage Card */}
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <View style={styles.titleRow}>
            <Gauge size={14} color={Colors.textSecondary} />
            <Text style={styles.sectionTitle}>Usage</Text>
          </View>
          <Pressable onPress={onCycleRange} style={{padding: 4}}>
            <Text style={styles.dots}>•••</Text>
          </Pressable>
        </View>

        <SteppedUsageChart
          series={usage?.series || []}
          width={Math.max(220, panelWidth - 32)}
          height={112}
        />

        <View style={styles.kpiGrid}>
          <View style={styles.kpiCol}>
            <Text style={Typography.label}>TOKENS</Text>
            <View style={styles.kpiValueRow}>
              <ArrowUpRight size={13} color={Colors.lime} />
              <Text style={styles.kpiNum}>{usage?.tokens_total ?? 0}</Text>
            </View>
          </View>
          <View style={styles.kpiDivider} />
          <View style={styles.kpiCol}>
            <Text style={Typography.label}>TASKS</Text>
            <View style={styles.kpiValueRow}>
              <ArrowDownRight size={13} color={Colors.teal} />
              <Text style={styles.kpiNum}>{usage?.tasks_total ?? 0}</Text>
            </View>
          </View>
          <View style={styles.kpiDivider} />
          <View style={styles.kpiCol}>
            <Text style={Typography.label}>ERRORS</Text>
            <View style={styles.kpiValueRow}>
              <ArrowDownRight size={13} color={Colors.red} />
              <Text style={styles.kpiNum}>{usage?.error_rate ?? 0}%</Text>
            </View>
          </View>
        </View>
      </View>

      <View style={styles.hr} />

      {/* 2. Reasoning Trace Timeline */}
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <View style={styles.titleRow}>
            <GitBranch size={14} color={Colors.textSecondary} />
            <Text style={styles.sectionTitle}>Reasoning Trace</Text>
          </View>
          <Text style={styles.traceCount}>{traceItems.length}</Text>
        </View>

        <View style={styles.timeline}>
          {traceItems.slice(0, 6).map((item, idx) => {
            const isError = item.status === 'error';
            const isActive = idx === 0 && !isError;
            return (
              <View key={item.id || `${idx}`} style={styles.traceRow}>
                <Text
                  style={[
                    styles.traceTime,
                    isError && {color: Colors.red},
                  ]}>
                  {item.time_label}
                </Text>
                <View style={styles.railCol}>
                  <View
                    style={[
                      styles.traceDot,
                      isActive && styles.traceDotActive,
                      isError && styles.traceDotError,
                    ]}
                  />
                  {idx < Math.min(traceItems.length, 6) - 1 && (
                    <View style={styles.railLine} />
                  )}
                </View>
                <View
                  style={[
                    styles.traceCard,
                    isActive && styles.traceCardActive,
                  ]}>
                  <Text
                    numberOfLines={2}
                    style={[
                      styles.traceTitle,
                      isActive && {color: Colors.textPrimary, fontWeight: '600'},
                      isError && {color: Colors.red},
                    ]}>
                    {item.title}
                  </Text>
                  {item.detail ? (
                    <Text numberOfLines={1} style={styles.traceDetail}>
                      {item.detail}
                    </Text>
                  ) : null}
                </View>
              </View>
            );
          })}

          {traceItems.length === 0 && (
            <Text style={styles.emptyTrace}>
              Awaiting live orchestrator events...
            </Text>
          )}
        </View>
      </View>

      <View style={styles.hr} />

      {/* 3. Memory Snapshot */}
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <View style={styles.titleRow}>
            <Zap size={14} color={Colors.textSecondary} />
            <Text style={styles.sectionTitle}>Memory Snapshot</Text>
          </View>
          <Pressable onPress={onExportMemory || onNavigateMemory} style={styles.exportBtn}>
            <Download size={14} color={Colors.teal} />
          </Pressable>
        </View>

        <Pressable onPress={onNavigateMemory} style={styles.snapshotCard}>
          <View style={styles.txtIconBox}>
            <FileText size={20} color={Colors.teal} />
            <Text style={styles.txtLabel}>TXT</Text>
          </View>
          <View style={styles.snapshotBody}>
            <Text style={styles.snapshotHeader}>
              {memory?.title || 'SEMANTIC CONTEXT'} ({memory?.total_facts ?? 0})
            </Text>
            <Text numberOfLines={3} style={styles.snapshotSummary}>
              {memory?.summary ||
                'Semantic memory active and indexing operator facts.'}
            </Text>
          </View>
        </Pressable>
      </View>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    backgroundColor: Colors.bgElevated,
    borderLeftWidth: 1,
    borderLeftColor: Colors.borderSubtle,
    height: '100%',
  },
  scroll: {
    flex: 1,
  },
  content: {
    padding: 16,
    gap: 16,
  },
  section: {
    gap: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  sectionTitle: {
    fontSize: 13.5,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  dots: {
    color: Colors.textMuted,
    fontSize: 12,
    letterSpacing: 1.5,
  },
  traceCount: {
    fontSize: 11,
    color: Colors.textMuted,
    backgroundColor: Colors.bgCard,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: Radii.sm,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  kpiGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
  },
  kpiCol: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
  },
  kpiDivider: {
    width: 1,
    height: 26,
    backgroundColor: Colors.borderSubtle,
  },
  kpiValueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  kpiNum: {
    fontSize: 15,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  hr: {
    height: 1,
    backgroundColor: Colors.borderSubtle,
  },
  timeline: {
    gap: 8,
  },
  traceRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  traceTime: {
    width: 36,
    fontSize: 10.5,
    color: Colors.textMuted,
    paddingTop: 4,
    fontFamily: Typography.monoFamily,
  },
  railCol: {
    width: 14,
    alignItems: 'center',
    paddingTop: 6,
  },
  traceDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: Colors.textMuted,
  },
  traceDotActive: {
    backgroundColor: Colors.lime,
    shadowColor: Colors.lime,
    shadowOpacity: 0.9,
    shadowRadius: 5,
  },
  traceDotError: {
    backgroundColor: Colors.red,
  },
  railLine: {
    width: 1,
    height: 22,
    backgroundColor: Colors.borderSubtle,
    marginTop: 4,
  },
  traceCard: {
    flex: 1,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: Radii.sm,
  },
  traceCardActive: {
    backgroundColor: 'rgba(190, 242, 100, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(190, 242, 100, 0.28)',
  },
  traceTitle: {
    fontSize: 11.5,
    color: Colors.textSecondary,
    lineHeight: 16,
  },
  traceDetail: {
    fontSize: 10,
    color: Colors.textMuted,
    marginTop: 2,
  },
  emptyTrace: {
    fontSize: 12,
    color: Colors.textMuted,
    fontStyle: 'italic',
  },
  exportBtn: {
    padding: 4,
  },
  snapshotCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: Radii.md,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  txtIconBox: {
    width: 44,
    height: 52,
    borderRadius: Radii.sm,
    backgroundColor: 'rgba(45, 212, 191, 0.1)',
    borderWidth: 1,
    borderColor: Colors.borderActive,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  txtLabel: {
    fontSize: 9,
    fontWeight: '700',
    color: Colors.teal,
    letterSpacing: 0.6,
  },
  snapshotBody: {
    flex: 1,
    gap: 3,
  },
  snapshotHeader: {
    fontSize: 10.5,
    fontWeight: '700',
    color: Colors.textPrimary,
    letterSpacing: 0.6,
  },
  snapshotSummary: {
    fontSize: 11.5,
    color: Colors.textSecondary,
    lineHeight: 16,
  },
});

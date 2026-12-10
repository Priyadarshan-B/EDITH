import React, {useEffect, useState} from 'react';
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
  ArrowUpDown,
  Brain,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Database,
  Plus,
  Search,
  Shield,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react-native';
import {Colors, Radii, Typography, loadColor} from '../theme/tokens';
import {EnginesCard} from '../components/ui/EnginesCard';
import {api} from '../api/client';
import {queryKeys} from '../api/queryClient';
import {useSystemStore} from '../stores/systemStore';
import {ConsumptionSubTab} from '../types';
import {useResponsiveLayout} from '../theme/styles';
import {SettingsPanel} from '../components/settings/SettingsPanel';
import {PcHealthCard} from '../components/ui/PcHealthCard';
import {GlassCard} from '../components/ui/GlassCard';
import {RadialGauge} from '../components/ui/RadialGauge';
import {StatusBadge} from '../components/ui/StatusBadge';

interface ConsumptionScreenProps {
  initialSubTab?: ConsumptionSubTab;
}

export const ConsumptionScreen: React.FC<ConsumptionScreenProps> = ({
  initialSubTab = 'system',
}) => {
  const qc = useQueryClient();
  const {hardware, isConnected} = useSystemStore();
  const localModel = useSystemStore(s => s.localModel);
  const [subTab, setSubTab] = useState<ConsumptionSubTab>(initialSubTab);
  const {isMobile} = useResponsiveLayout();

  const [factInput, setFactInput] = useState('');
  const [semanticQuery, setSemanticQuery] = useState('');
  const [semanticResults, setSemanticResults] = useState<any[]>([]);
  const [selectedTable, setSelectedTable] = useState<string>('conversations');
  const [dbSearch, setDbSearch] = useState('');
  const [dbOffset, setDbOffset] = useState(0);
  const [dbSortDir, setDbSortDir] = useState<'desc' | 'asc'>('desc');
  const [selectedRow, setSelectedRow] = useState<Record<string, any> | null>(null);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  const {data: telemetry, refetch: refetchTel, isRefetching: telRefetching} = useQuery({
    queryKey: queryKeys.telemetry,
    queryFn: () => api.getTelemetry(),
    enabled: isConnected && subTab === 'system',
    refetchInterval: 3000,
  });

  const {data: facts = [], refetch: refetchFacts} = useQuery({
    queryKey: queryKeys.facts(),
    queryFn: () => api.getFacts(),
    enabled: isConnected && subTab === 'memory',
  });

  const {data: training} = useQuery({
    queryKey: queryKeys.training,
    queryFn: () => api.getTrainingStatus(),
    enabled: isConnected && subTab === 'memory',
  });

  const {data: dbInfo, refetch: refetchDbInfo} = useQuery({
    queryKey: queryKeys.databaseInfo,
    queryFn: () => api.getDatabaseInfo(),
    enabled: isConnected && subTab === 'database',
  });

  const {data: tableData, refetch: refetchTable, isRefetching: dbRefetching} = useQuery({
    queryKey: ['table-data', selectedTable, dbOffset, dbSearch, dbSortDir],
    queryFn: () =>
      api.getTableData(selectedTable, 15, dbOffset, dbSearch, undefined, dbSortDir),
    enabled: isConnected && subTab === 'database' && Boolean(selectedTable),
  });

  const {data: auditLogs = [], refetch: refetchAudit} = useQuery({
    queryKey: queryKeys.auditLogs,
    queryFn: () => api.getAuditLogs(50),
    enabled: isConnected && subTab === 'security',
  });

  const addFact = useMutation({
    mutationFn: (content: string) => api.createFact(content),
    onSuccess: () => {
      setFactInput('');
      qc.invalidateQueries({queryKey: queryKeys.facts()});
    },
  });

  const removeFact = useMutation({
    mutationFn: (id: string) => api.deleteFact(id),
    onSuccess: () => qc.invalidateQueries({queryKey: queryKeys.facts()}),
  });

  const runTraining = useMutation({
    mutationFn: () => api.runPersonalizationNow(),
    onSuccess: () => qc.invalidateQueries({queryKey: queryKeys.training}),
  });

  const toggleTraining = useMutation({
    mutationFn: (enabled: boolean) => api.toggleContinuousTraining(enabled),
    onSuccess: () => qc.invalidateQueries({queryKey: queryKeys.training}),
  });

  const handleSemanticSearch = async () => {
    if (!semanticQuery.trim()) return;
    try {
      const res = await api.queryMemory(semanticQuery.trim(), 5);
      setSemanticResults(res);
    } catch {}
  };

  const handleRefresh = () => {
    if (subTab === 'system') refetchTel();
    else if (subTab === 'memory') refetchFacts();
    else if (subTab === 'database') {
      refetchDbInfo();
      refetchTable();
    } else if (subTab === 'security') refetchAudit();
  };

  const TABS: {key: ConsumptionSubTab; label: string; icon: any}[] = [
    {key: 'system', label: 'System', icon: Cpu},
    {key: 'settings', label: 'Settings', icon: SlidersHorizontal},
    {key: 'memory', label: 'Memory', icon: Brain},
    {key: 'database', label: 'DB', icon: Database},
    {key: 'security', label: 'Security', icon: Shield},
  ];

  const totalRows = tableData?.total_rows ?? 0;

  return (
    <View style={styles.root}>
      <View style={styles.subBar}>
        <View style={styles.subBarContent}>
          {TABS.map(t => {
            const Icon = t.icon;
            const active = subTab === t.key;
            return (
              <Pressable
                key={t.key}
                onPress={() => setSubTab(t.key)}
                accessibilityRole="tab"
                accessibilityState={{selected: active}}
                style={[styles.subPill, isMobile && styles.subPillMobile, active && styles.subPillActive]}>
                <Icon
                  size={13}
                  color={active ? Colors.teal : Colors.textMuted}
                />
                <Text
                  numberOfLines={1}
                  style={[styles.subPillText, isMobile && {fontSize: 10.5}, active && {color: Colors.teal}]}>
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.body}
        refreshControl={
          <RefreshControl
            refreshing={telRefetching || dbRefetching}
            onRefresh={handleRefresh}
            tintColor={Colors.teal}
          />
        }>
        {subTab === 'settings' && <SettingsPanel />}
        {subTab === 'system' && <PcHealthCard />}
        {subTab === 'system' && (
          <View style={styles.sectionGap}>
            <View style={styles.gaugeGrid}>
              <GlassCard style={styles.gaugeCard}>
                <RadialGauge
                  percent={telemetry?.cpu.total_percent ?? 0}
                  size={66}
                  color={loadColor(telemetry?.cpu.total_percent ?? 0)}
                />
                <Text style={styles.gaugeLabel}>CPU LOAD</Text>
                <Text style={styles.gaugeSub}>
                  {telemetry?.cpu.cores_physical ?? hardware?.cpu_cores_physical ?? 4}C /{' '}
                  {telemetry?.cpu.threads_logical ?? hardware?.cpu_threads_logical ?? 8}T
                </Text>
              </GlassCard>

              <GlassCard style={styles.gaugeCard}>
                <RadialGauge
                  percent={telemetry?.memory.percent ?? 0}
                  size={66}
                  color={loadColor(telemetry?.memory.percent ?? 0)}
                />
                <Text style={styles.gaugeLabel}>RAM USAGE</Text>
                <Text style={styles.gaugeSub}>
                  {telemetry?.memory.used_gb ?? 0} / {telemetry?.memory.total_gb ?? 16} GB
                </Text>
              </GlassCard>

              <GlassCard style={styles.gaugeCard}>
                <RadialGauge
                  percent={telemetry?.disk.percent ?? 0}
                  size={66}
                  color={loadColor(telemetry?.disk.percent ?? 0)}
                />
                <Text style={styles.gaugeLabel}>DISK SPACE</Text>
                <Text style={styles.gaugeSub}>
                  {telemetry?.disk.free_gb ?? 0} GB free
                </Text>
              </GlassCard>
            </View>

            <EnginesCard />

            <GlassCard style={styles.card}>
              <Text style={Typography.h2}>Hardware Acceleration Profile</Text>
              <Text style={styles.muted}>
                Device: {hardware?.device_name || 'Detecting...'}
              </Text>
              <Text style={styles.muted}>
                Profile: {hardware?.recommended_profile || 'cpu_efficient'} • Whisper:{' '}
                {hardware?.whisper_device || 'cpu'} ({hardware?.whisper_compute || 'int8'})
              </Text>
              <Text style={styles.muted}>
                Ollama Runtime: {hardware?.ollama_available ? 'Installed' : 'Not found'} •
                Local model: {localModel || 'none installed'}
              </Text>
            </GlassCard>
          </View>
        )}

        {subTab === 'memory' && (
          <View style={styles.sectionGap}>
            <GlassCard variant="featured" style={styles.card}>
              <View style={styles.rowBetween}>
                <View style={{flex: 1, minWidth: 0}}>
                  <Text style={Typography.h2}>Continuous Personalization</Text>
                  <Text style={styles.muted}>
                    {training?.total_pairs ?? 0} learned patterns •{' '}
                    {training?.enabled ? 'Active' : 'Paused'}
                  </Text>
                </View>
                <View style={{flexDirection: 'row', gap: 8}}>
                  <Pressable
                    onPress={() => toggleTraining.mutate(!training?.enabled)}
                    style={styles.secondaryBtn}>
                    <Text style={styles.secondaryBtnText}>
                      {training?.enabled ? 'Pause' : 'Enable'}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => runTraining.mutate()}
                    style={styles.secondaryBtn}>
                    <Sparkles size={13} color={Colors.teal} />
                    <Text style={styles.secondaryBtnText}>Run</Text>
                  </Pressable>
                </View>
              </View>
            </GlassCard>

            <GlassCard style={styles.card}>
              <Text style={Typography.h2}>Semantic Vector Query</Text>
              <View style={styles.inputRow}>
                <TextInput
                  value={semanticQuery}
                  onChangeText={setSemanticQuery}
                  placeholder="Search vector memory..."
                  placeholderTextColor={Colors.textDim}
                  style={styles.input}
                />
                <Pressable onPress={handleSemanticSearch} style={styles.primaryBtn}>
                  <Search size={14} color={Colors.bgBase} />
                  <Text style={styles.primaryBtnText}>Query</Text>
                </Pressable>
              </View>
              {semanticResults.map(r => (
                <View key={r.id} style={styles.itemRow}>
                  <View style={{flex: 1, minWidth: 0}}>
                    <Text style={styles.itemTitle}>{r.content}</Text>
                    <Text style={styles.itemSub}>
                      {r.category} • distance {Number(r.distance).toFixed(3)}
                    </Text>
                  </View>
                </View>
              ))}
            </GlassCard>

            <GlassCard style={styles.card}>
              <Text style={Typography.h2}>Stored Facts ({facts.length})</Text>
              <View style={styles.inputRow}>
                <TextInput
                  value={factInput}
                  onChangeText={setFactInput}
                  placeholder="Register a preference or fact..."
                  placeholderTextColor={Colors.textDim}
                  style={styles.input}
                />
                <Pressable
                  onPress={() =>
                    factInput.trim() && addFact.mutate(factInput.trim())
                  }
                  style={styles.secondaryBtn}>
                  <Plus size={14} color={Colors.teal} />
                  <Text style={styles.secondaryBtnText}>Save</Text>
                </Pressable>
              </View>

              {facts.map(f => (
                <View key={f.id} style={styles.itemRow}>
                  <View style={{flex: 1, minWidth: 0}}>
                    <Text style={styles.itemTitle}>{f.fact_content}</Text>
                    <Text style={styles.itemSub}>
                      {f.category} • confidence {Math.round(f.confidence_score * 100)}%
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => removeFact.mutate(f.id)}
                    style={styles.iconBtn}>
                    <Trash2 size={14} color={Colors.textMuted} />
                  </Pressable>
                </View>
              ))}
            </GlassCard>
          </View>
        )}

        {subTab === 'database' && (
          <View style={styles.sectionGap}>
            <GlassCard variant="featured" style={styles.card}>
              <View style={styles.rowBetween}>
                <Text style={Typography.h2}>
                  SQLite WAL DB ({dbInfo?.size_kb ?? 0} KB)
                </Text>
                <Pressable
                  onPress={() =>
                    setDbSortDir(d => (d === 'desc' ? 'asc' : 'desc'))
                  }
                  style={styles.secondaryBtn}>
                  <ArrowUpDown size={13} color={Colors.teal} />
                  <Text style={styles.secondaryBtnText}>
                    {dbSortDir.toUpperCase()}
                  </Text>
                </Pressable>
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{gap: 8}}>
                {(dbInfo?.tables || []).map(tbl => {
                  const active = tbl.name === selectedTable;
                  return (
                    <Pressable
                      key={tbl.name}
                      onPress={() => {
                        setSelectedTable(tbl.name);
                        setDbOffset(0);
                      }}
                      style={[styles.subPill, active && styles.subPillActive]}>
                      <Text
                        style={[
                          styles.subPillText,
                          active && {color: Colors.teal},
                        ]}>
                        {tbl.name} ({tbl.row_count})
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              <TextInput
                value={dbSearch}
                onChangeText={val => {
                  setDbSearch(val);
                  setDbOffset(0);
                }}
                placeholder={`Filter rows in ${selectedTable}...`}
                placeholderTextColor={Colors.textDim}
                style={styles.input}
              />

              <View style={styles.rowBetween}>
                <Text style={styles.muted}>
                  Rows {totalRows === 0 ? 0 : dbOffset + 1}–
                  {Math.min(totalRows, dbOffset + (tableData?.rows?.length ?? 0))} of{' '}
                  {totalRows}
                </Text>
                <View style={{flexDirection: 'row', gap: 8}}>
                  <Pressable
                    disabled={dbOffset === 0}
                    onPress={() => setDbOffset(o => Math.max(0, o - 15))}
                    style={[
                      styles.pageBtn,
                      dbOffset === 0 && {opacity: 0.4},
                    ]}>
                    <ChevronLeft size={14} color={Colors.textPrimary} />
                  </Pressable>
                  <Pressable
                    disabled={dbOffset + 15 >= totalRows}
                    onPress={() => setDbOffset(o => o + 15)}
                    style={[
                      styles.pageBtn,
                      dbOffset + 15 >= totalRows && {opacity: 0.4},
                    ]}>
                    <ChevronRight size={14} color={Colors.textPrimary} />
                  </Pressable>
                </View>
              </View>

              {(tableData?.rows || []).map((row, idx) => {
                const entries = Object.entries(row).slice(0, 4);
                return (
                  <Pressable
                    key={idx}
                    onPress={() => setSelectedRow(row)}
                    style={styles.dbRowCard}>
                    {entries.map(([k, v]) => (
                      <View key={k} style={styles.dbKvRow}>
                        <Text style={styles.dbKey}>{k}:</Text>
                        <Text numberOfLines={1} style={styles.dbVal}>
                          {String(v ?? 'null')}
                        </Text>
                      </View>
                    ))}
                  </Pressable>
                );
              })}
            </GlassCard>
          </View>
        )}

        {subTab === 'security' && (
          <View style={styles.sectionGap}>
            {auditLogs.length === 0 && (
              <GlassCard style={styles.card}>
                <Text style={styles.muted}>No security audit events recorded yet.</Text>
              </GlassCard>
            )}
            {auditLogs.map(log => (
              <GlassCard
                key={log.id}
                variant={log.status === 'failed' ? 'danger' : 'default'}
                style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.itemTitle, {flex: 1, minWidth: 0}]}>
                    {log.action_name}
                  </Text>
                  <StatusBadge
                    status={
                      log.status === 'success'
                        ? 'RUNNING'
                        : log.status === 'failed'
                          ? 'FAILED'
                          : 'IDLED'
                    }
                  />
                </View>
                <Text style={styles.itemSub}>
                  Tier: {log.risk_tier} • Mode: {log.authorization_mode} •{' '}
                  {new Date(log.executed_at).toLocaleString()}
                </Text>
              </GlassCard>
            ))}
          </View>
        )}
      </ScrollView>

      {/* Full DB Row Inspector Modal */}
      <Modal
        visible={Boolean(selectedRow)}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedRow(null)}>
        <View style={styles.modalOverlay}>
          <GlassCard variant="featured" style={styles.modalCard}>
            <View style={styles.rowBetween}>
              <Text style={Typography.h2}>Row Inspector ({selectedTable})</Text>
              <Pressable onPress={() => setSelectedRow(null)} style={{padding: 4}}>
                <X size={16} color={Colors.textSecondary} />
              </Pressable>
            </View>
            <ScrollView style={{maxHeight: 340}}>
              {selectedRow &&
                Object.entries(selectedRow).map(([k, v]) => (
                  <View key={k} style={styles.modalRowField}>
                    <Text style={styles.dbKey}>{k}</Text>
                    <Text selectable style={styles.monoRow}>
                      {typeof v === 'object' ? JSON.stringify(v, null, 2) : String(v ?? 'null')}
                    </Text>
                  </View>
                ))}
            </ScrollView>
          </GlassCard>
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: Colors.bgBase,
  },
  subBar: {
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
    backgroundColor: Colors.bgElevated,
    paddingVertical: 8,
  },
  subBarContent: {
    flexDirection: 'row',
    paddingHorizontal: 10,
    alignItems: 'center',
    gap: 6,
  },
  subPillMobile: {
    flexDirection: 'column',
    gap: 3,
    paddingHorizontal: 2,
    paddingVertical: 6,
  },
  subPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 6,
    paddingVertical: 7,
    borderRadius: Radii.sm,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  subPillActive: {
    borderColor: Colors.borderActive,
    backgroundColor: Colors.tealGlow,
  },
  subPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  body: {
    padding: 16,
    paddingBottom: 32,
  },
  sectionGap: {
    gap: 14,
  },
  gaugeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  gaugeCard: {
    flex: 1,
    minWidth: 130,
    padding: 14,
    alignItems: 'center',
    gap: 8,
  },
  gaugeLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.9,
    color: Colors.textMuted,
  },
  gaugeSub: {
    fontSize: 12,
    color: Colors.textPrimary,
    fontWeight: '500',
  },
  card: {
    padding: 15,
    gap: 11,
  },
  muted: {
    fontSize: 12,
    color: Colors.textSecondary,
    lineHeight: 18,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  inputRow: {
    flexDirection: 'row',
    gap: 8,
  },
  input: {
    flex: 1,
    minWidth: 0,
    height: 38,
    backgroundColor: Colors.bgInput,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    borderRadius: Radii.sm,
    paddingHorizontal: 10,
    color: Colors.textPrimary,
    fontSize: 12.5,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 14,
    height: 38,
    borderRadius: Radii.sm,
    backgroundColor: Colors.teal,
  },
  primaryBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: Colors.bgBase,
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    height: 34,
    borderRadius: Radii.sm,
    borderWidth: 1,
    borderColor: Colors.borderActive,
    backgroundColor: Colors.tealGlow,
  },
  secondaryBtnText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: Colors.teal,
  },
  pageBtn: {
    width: 32,
    height: 32,
    borderRadius: Radii.sm,
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dbRowCard: {
    padding: 10,
    borderRadius: Radii.sm,
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    gap: 4,
  },
  dbKvRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dbKey: {
    fontSize: 10.5,
    fontWeight: '700',
    color: Colors.teal,
    fontFamily: Typography.monoFamily,
  },
  dbVal: {
    flex: 1,
    minWidth: 0,
    fontSize: 11.5,
    color: Colors.textSecondary,
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: Radii.sm,
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  itemTitle: {
    fontSize: 13,
    fontWeight: '500',
    color: Colors.textPrimary,
  },
  itemSub: {
    fontSize: 11,
    color: Colors.textMuted,
    marginTop: 2,
  },
  monoRow: {
    fontSize: 11.5,
    color: Colors.textSecondary,
    fontFamily: Typography.monoFamily,
  },
  iconBtn: {
    padding: 6,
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
    maxWidth: 440,
    padding: 18,
    gap: 12,
  },
  modalRowField: {
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
    gap: 2,
  },
});

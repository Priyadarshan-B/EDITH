import React, {useState} from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  Brain,
  Cpu,
  Database,
  Plus,
  Search,
  Shield,
  Sparkles,
  Trash2,
} from 'lucide-react-native';
import {Colors, Radii, Typography} from '../theme/tokens';
import {api} from '../api/client';
import {queryKeys} from '../api/queryClient';
import {useSystemStore} from '../stores/systemStore';
import {GlassCard} from '../components/ui/GlassCard';
import {RadialGauge} from '../components/ui/RadialGauge';
import {StatusBadge} from '../components/ui/StatusBadge';

type ConsumptionSubTab = 'system' | 'memory' | 'database' | 'security';

export const ConsumptionScreen: React.FC = () => {
  const qc = useQueryClient();
  const [subTab, setSubTab] = useState<ConsumptionSubTab>('system');
  const {hardware} = useSystemStore();

  const [factInput, setFactInput] = useState('');
  const [semanticQuery, setSemanticQuery] = useState('');
  const [semanticResults, setSemanticResults] = useState<any[]>([]);
  const [selectedTable, setSelectedTable] = useState<string>('conversations');
  const [dbSearch, setDbSearch] = useState('');

  const {data: telemetry} = useQuery({
    queryKey: queryKeys.telemetry,
    queryFn: () => api.getTelemetry(),
    enabled: subTab === 'system',
    refetchInterval: 3000,
  });

  const {data: facts = []} = useQuery({
    queryKey: queryKeys.facts(),
    queryFn: () => api.getFacts(),
    enabled: subTab === 'memory',
  });

  const {data: training} = useQuery({
    queryKey: queryKeys.training,
    queryFn: () => api.getTrainingStatus(),
    enabled: subTab === 'memory',
  });

  const {data: dbInfo} = useQuery({
    queryKey: queryKeys.databaseInfo,
    queryFn: () => api.getDatabaseInfo(),
    enabled: subTab === 'database',
  });

  const {data: tableData} = useQuery({
    queryKey: queryKeys.tableData(selectedTable, 0, dbSearch),
    queryFn: () => api.getTableData(selectedTable, 25, 0, dbSearch),
    enabled: subTab === 'database' && Boolean(selectedTable),
  });

  const {data: auditLogs = []} = useQuery({
    queryKey: queryKeys.auditLogs,
    queryFn: () => api.getAuditLogs(50),
    enabled: subTab === 'security',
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

  const handleSemanticSearch = async () => {
    if (!semanticQuery.trim()) return;
    try {
      const res = await api.queryMemory(semanticQuery.trim(), 5);
      setSemanticResults(res);
    } catch {}
  };

  const TABS: {key: ConsumptionSubTab; label: string; icon: any}[] = [
    {key: 'system', label: 'System & Hardware', icon: Cpu},
    {key: 'memory', label: 'Semantic Memory', icon: Brain},
    {key: 'database', label: 'SQLite Explorer', icon: Database},
    {key: 'security', label: 'Security Audit', icon: Shield},
  ];

  return (
    <View style={styles.root}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.subBar}
        contentContainerStyle={styles.subBarContent}>
        {TABS.map(t => {
          const Icon = t.icon;
          const active = subTab === t.key;
          return (
            <Pressable
              key={t.key}
              onPress={() => setSubTab(t.key)}
              style={[styles.subPill, active && styles.subPillActive]}>
              <Icon
                size={13}
                color={active ? Colors.teal : Colors.textMuted}
              />
              <Text style={[styles.subPillText, active && {color: Colors.teal}]}>
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <ScrollView contentContainerStyle={styles.body}>
        {subTab === 'system' && (
          <View style={styles.sectionGap}>
            <View style={styles.gaugeGrid}>
              <GlassCard variant="featured" style={styles.gaugeCard}>
                <RadialGauge
                  percent={telemetry?.cpu.total_percent ?? 0}
                  size={68}
                  color={Colors.cyan}
                />
                <Text style={styles.gaugeLabel}>CPU LOAD</Text>
                <Text style={styles.gaugeSub}>
                  {telemetry?.cpu.cores_physical ?? hardware?.cpu_cores_physical ?? 4}C /{' '}
                  {telemetry?.cpu.threads_logical ?? hardware?.cpu_threads_logical ?? 8}T
                </Text>
              </GlassCard>

              <GlassCard variant="featured" style={styles.gaugeCard}>
                <RadialGauge
                  percent={telemetry?.memory.percent ?? 0}
                  size={68}
                  color={Colors.teal}
                />
                <Text style={styles.gaugeLabel}>RAM USAGE</Text>
                <Text style={styles.gaugeSub}>
                  {telemetry?.memory.used_gb ?? 0} / {telemetry?.memory.total_gb ?? 16} GB
                </Text>
              </GlassCard>

              <GlassCard style={styles.gaugeCard}>
                <RadialGauge
                  percent={telemetry?.disk.percent ?? 0}
                  size={68}
                  color={Colors.lime}
                />
                <Text style={styles.gaugeLabel}>DISK SPACE</Text>
                <Text style={styles.gaugeSub}>
                  {telemetry?.disk.free_gb ?? 0} GB free
                </Text>
              </GlassCard>
            </View>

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
                Ollama Local Runtime: {hardware?.ollama_available ? 'Online' : 'Offline'} •
                Recommended Model: {hardware?.recommended_model || 'gemma4:e2b'}
              </Text>
            </GlassCard>
          </View>
        )}

        {subTab === 'memory' && (
          <View style={styles.sectionGap}>
            <GlassCard variant="featured" style={styles.card}>
              <View style={styles.rowBetween}>
                <View>
                  <Text style={Typography.h2}>Continuous Personalization</Text>
                  <Text style={styles.muted}>
                    {training?.total_pairs ?? 0} learned patterns • Enabled:{' '}
                    {training?.enabled ? 'Yes' : 'No'}
                  </Text>
                </View>
                <Pressable
                  onPress={() => runTraining.mutate()}
                  style={styles.secondaryBtn}>
                  <Sparkles size={13} color={Colors.teal} />
                  <Text style={styles.secondaryBtnText}>Run Cycle</Text>
                </Pressable>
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
                  <View style={{flex: 1}}>
                    <Text style={styles.itemTitle}>{r.content}</Text>
                    <Text style={styles.itemSub}>
                      {r.category} • distance {Number(r.distance).toFixed(3)}
                    </Text>
                  </View>
                </View>
              ))}
            </GlassCard>

            <GlassCard style={styles.card}>
              <Text style={Typography.h2}>Stored Operator Facts ({facts.length})</Text>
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
                  <View style={{flex: 1}}>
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
            <GlassCard style={styles.card}>
              <Text style={Typography.h2}>
                SQLite WAL Explorer ({dbInfo?.size_kb ?? 0} KB)
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{gap: 8}}>
                {(dbInfo?.tables || []).map(tbl => {
                  const active = tbl.name === selectedTable;
                  return (
                    <Pressable
                      key={tbl.name}
                      onPress={() => setSelectedTable(tbl.name)}
                      style={[
                        styles.subPill,
                        active && styles.subPillActive,
                      ]}>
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
                onChangeText={setDbSearch}
                placeholder={`Filter rows in ${selectedTable}...`}
                placeholderTextColor={Colors.textDim}
                style={styles.input}
              />

              <Text style={styles.muted}>
                Showing {tableData?.rows?.length ?? 0} of {tableData?.total_rows ?? 0} rows
              </Text>

              {(tableData?.rows || []).slice(0, 20).map((row, idx) => (
                <View key={idx} style={styles.itemRow}>
                  <Text numberOfLines={3} style={styles.monoRow}>
                    {JSON.stringify(row)}
                  </Text>
                </View>
              ))}
            </GlassCard>
          </View>
        )}

        {subTab === 'security' && (
          <View style={styles.sectionGap}>
            {auditLogs.map(log => (
              <GlassCard
                key={log.id}
                variant={log.status === 'failed' ? 'danger' : 'default'}
                style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={styles.itemTitle}>{log.action_name}</Text>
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
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: Colors.bgBase,
  },
  subBar: {
    maxHeight: 50,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
    backgroundColor: Colors.bgElevated,
  },
  subBarContent: {
    paddingHorizontal: 14,
    alignItems: 'center',
    gap: 8,
  },
  subPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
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
    minWidth: 140,
    padding: 16,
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
    padding: 16,
    gap: 12,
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
  },
  inputRow: {
    flexDirection: 'row',
    gap: 8,
  },
  input: {
    flex: 1,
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
    paddingHorizontal: 12,
    height: 36,
    borderRadius: Radii.sm,
    borderWidth: 1,
    borderColor: Colors.borderActive,
    backgroundColor: Colors.tealGlow,
  },
  secondaryBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.teal,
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
    fontSize: 11,
    color: Colors.textSecondary,
    fontFamily: Typography.monoFamily,
  },
  iconBtn: {
    padding: 6,
  },
});

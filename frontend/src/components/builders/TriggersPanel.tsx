import React, {useState} from 'react';
import {ActivityIndicator, Pressable, StyleSheet, Switch, Text, TextInput, View} from 'react-native';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
  BatteryCharging,
  BatteryLow,
  Bell,
  HardDrive,
  MemoryStick,
  Play,
  Plus,
  Rocket,
  Terminal,
  Trash2,
  Zap,
} from 'lucide-react-native';
import {Colors, Radii, Typography} from '../../theme/tokens';
import {useSystemStore} from '../../stores/systemStore';
import {
  TriggerAction,
  TriggerActionType,
  TriggerCondition,
  TriggerConditionType,
  TriggerItem,
  triggersApi,
} from '../../api/life';
import {GlassCard} from '../ui/GlassCard';

const CONDITION_OPTIONS: {value: TriggerConditionType; label: string; Icon: any}[] = [
  {value: 'battery_below', label: 'Battery low', Icon: BatteryLow},
  {value: 'battery_above', label: 'Battery high', Icon: BatteryCharging},
  {value: 'disk_free_below', label: 'Disk almost full', Icon: HardDrive},
  {value: 'ram_usage_above', label: 'RAM heavy', Icon: MemoryStick},
];

const ACTION_OPTIONS: {value: TriggerActionType; label: string; Icon: any}[] = [
  {value: 'notify', label: 'Notify me', Icon: Bell},
  {value: 'run_routine', label: 'Run routine', Icon: Zap},
  {value: 'run_mode', label: 'Run mode', Icon: Rocket},
  {value: 'command', label: 'Run command', Icon: Terminal},
];

function conditionText(c: TriggerCondition): string {
  switch (c.type) {
    case 'battery_below':
      return `Battery drops below ${c.percent}%${c.only_unplugged ? ' (only when unplugged)' : ''}`;
    case 'battery_above':
      return `Battery rises above ${c.percent}%`;
    case 'disk_free_below':
      return `Free disk space drops below ${c.percent}%`;
    case 'ram_usage_above':
      return `RAM usage climbs above ${c.percent}%`;
    default:
      return c.type;
  }
}

function actionText(a: TriggerAction): string {
  switch (a.type) {
    case 'notify':
      return `Notify: ${a.title}${a.body ? ` — ${a.body}` : ''}`;
    case 'run_routine':
      return `Run routine "${a.name}"`;
    case 'run_mode':
      return `Run mode "${a.id}"`;
    case 'command':
      return `Run command "${a.text}"`;
    default:
      return a.type;
  }
}

const fmtPct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${Math.round(v)}%`);

/** Automate tab: reactive automations — "when this happens, do that". */
export const TriggersPanel: React.FC = () => {
  const qc = useQueryClient();
  const isConnected = useSystemStore(s => s.isConnected);

  const [busy, setBusy] = useState<string | null>(null);
  const [testMsg, setTestMsg] = useState<{title: string; text: string; ok: boolean} | null>(null);

  // form state
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState('');
  const [condType, setCondType] = useState<TriggerConditionType>('battery_below');
  const [condPercent, setCondPercent] = useState('20');
  const [onlyUnplugged, setOnlyUnplugged] = useState(false);
  const [actType, setActType] = useState<TriggerActionType>('notify');
  const [actTitle, setActTitle] = useState('');
  const [actBody, setActBody] = useState('');
  const [actRoutine, setActRoutine] = useState('');
  const [actMode, setActMode] = useState('');
  const [actCommand, setActCommand] = useState('');
  const [cooldownMins, setCooldownMins] = useState('15');
  const [formError, setFormError] = useState<string | null>(null);

  const {data: metrics} = useQuery({
    queryKey: ['triggers', 'metrics'],
    queryFn: triggersApi.metrics,
    enabled: isConnected,
    refetchInterval: 15000,
  });

  const {data: listData, isLoading} = useQuery({
    queryKey: ['triggers'],
    queryFn: triggersApi.list,
    enabled: isConnected,
    refetchInterval: 30000,
  });
  const triggers = listData?.triggers ?? [];

  const refresh = () => qc.invalidateQueries({queryKey: ['triggers']});

  const toggle = async (t: TriggerItem) => {
    setBusy(t.id);
    try {
      await triggersApi.update(t.id, {enabled: !t.enabled});
      refresh();
    } finally {
      setBusy(null);
    }
  };

  const remove = async (t: TriggerItem) => {
    setBusy(t.id);
    try {
      await triggersApi.remove(t.id);
      refresh();
    } finally {
      setBusy(null);
    }
  };

  const test = async (t: TriggerItem) => {
    setBusy(t.id);
    setTestMsg(null);
    try {
      const r = await triggersApi.test(t.id);
      setTestMsg({
        title: t.name,
        text: `${r.message || r.status}${r.condition_now ? ` · condition now: ${r.condition_now}` : ''}`,
        ok: r.status === 'completed',
      });
      refresh();
    } catch (e: any) {
      setTestMsg({title: t.name, text: e?.message || 'Could not run the test.', ok: false});
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (!name.trim()) return setFormError('Give the trigger a name.');
    const pct = Number(condPercent);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      return setFormError('The threshold must be a number between 0 and 100.');
    }
    const condition: TriggerCondition = {type: condType, percent: Math.round(pct)};
    if (condType === 'battery_below') condition.only_unplugged = onlyUnplugged;

    const action: TriggerAction = {type: actType};
    if (actType === 'notify') {
      if (!actTitle.trim()) return setFormError('A notification needs a title.');
      action.title = actTitle.trim();
      action.body = actBody.trim();
    } else if (actType === 'run_routine') {
      if (!actRoutine.trim()) return setFormError('Pick which routine to run.');
      action.name = actRoutine.trim();
    } else if (actType === 'run_mode') {
      if (!actMode.trim()) return setFormError('Pick which mode to run.');
      action.id = actMode.trim();
    } else if (actType === 'command') {
      if (!actCommand.trim()) return setFormError('Type the command to run.');
      action.text = actCommand.trim();
    }

    const mins = Number(cooldownMins);
    const cooldown_seconds = Number.isFinite(mins) && mins >= 0 ? Math.round(mins * 60) : 900;

    setFormError(null);
    try {
      await triggersApi.create({name: name.trim(), condition, action, cooldown_seconds});
      setName('');
      setActTitle('');
      setActBody('');
      setActRoutine('');
      setActMode('');
      setActCommand('');
      setFormOpen(false);
      refresh();
    } catch (e: any) {
      setFormError(e?.message || 'Could not save the trigger.');
    }
  };

  return (
    <View style={styles.wrap}>
      {/* Live machine state the triggers watch */}
      <GlassCard style={styles.card}>
        <View style={styles.headRow}>
          <Text style={Typography.h2}>Live machine state</Text>
          <Text style={styles.caption}>What triggers react to</Text>
        </View>
        <View style={styles.metricRow}>
          <View style={styles.metric}>
            <BatteryLow size={16} color={Colors.teal} />
            <Text style={styles.metricValue}>{fmtPct(metrics?.battery_percent)}</Text>
            <Text style={styles.metricLabel}>
              {metrics?.battery_percent === null || metrics?.battery_percent === undefined
                ? 'No battery'
                : metrics?.battery_plugged
                ? 'Charging'
                : 'On battery'}
            </Text>
          </View>
          <View style={styles.metric}>
            <HardDrive size={16} color={Colors.teal} />
            <Text style={styles.metricValue}>{fmtPct(metrics?.disk_free_percent)}</Text>
            <Text style={styles.metricLabel}>Disk free</Text>
          </View>
          <View style={styles.metric}>
            <MemoryStick size={16} color={Colors.teal} />
            <Text style={styles.metricValue}>{fmtPct(metrics?.ram_used_percent)}</Text>
            <Text style={styles.metricLabel}>RAM used</Text>
          </View>
        </View>
      </GlassCard>

      {/* Header + new trigger */}
      <View style={styles.headRow}>
        <Text style={Typography.h2}>Smart triggers</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => setFormOpen(o => !o)}
          style={styles.newBtn}>
          <Plus size={14} color={Colors.teal} />
          <Text style={styles.newBtnText}>{formOpen ? 'Close' : 'New trigger'}</Text>
        </Pressable>
      </View>

      {formOpen && (
        <GlassCard variant="featured" style={styles.card}>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Name, e.g. Low battery alert"
            placeholderTextColor={Colors.textDim}
            style={styles.input}
          />

          <Text style={styles.fieldLabel}>WHEN</Text>
          <View style={styles.chipRow}>
            {CONDITION_OPTIONS.map(o => {
              const active = condType === o.value;
              return (
                <Pressable
                  key={o.value}
                  accessibilityRole="button"
                  onPress={() => setCondType(o.value)}
                  style={[styles.chip, active && styles.chipActive]}>
                  <o.Icon size={14} color={active ? Colors.textOnAccent : Colors.textSecondary} />
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{o.label}</Text>
                </Pressable>
              );
            })}
          </View>
          <View style={styles.pctRow}>
            <Text style={styles.muted}>Threshold</Text>
            <TextInput
              value={condPercent}
              onChangeText={setCondPercent}
              keyboardType="numeric"
              placeholder="20"
              placeholderTextColor={Colors.textDim}
              style={[styles.input, styles.pctInput]}
            />
            <Text style={styles.muted}>%</Text>
            {condType === 'battery_below' && (
              <View style={styles.switchRow}>
                <Text style={styles.muted}>Only when unplugged</Text>
                <Switch
                  value={onlyUnplugged}
                  onValueChange={setOnlyUnplugged}
                  trackColor={{true: Colors.teal, false: Colors.bgElevated}}
                  thumbColor={Colors.textOnAccent}
                />
              </View>
            )}
          </View>

          <Text style={styles.fieldLabel}>DO</Text>
          <View style={styles.chipRow}>
            {ACTION_OPTIONS.map(o => {
              const active = actType === o.value;
              return (
                <Pressable
                  key={o.value}
                  accessibilityRole="button"
                  onPress={() => setActType(o.value)}
                  style={[styles.chip, active && styles.chipActive]}>
                  <o.Icon size={14} color={active ? Colors.textOnAccent : Colors.textSecondary} />
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{o.label}</Text>
                </Pressable>
              );
            })}
          </View>
          {actType === 'notify' && (
            <>
              <TextInput
                value={actTitle}
                onChangeText={setActTitle}
                placeholder="Notification title, e.g. Plug me in"
                placeholderTextColor={Colors.textDim}
                style={styles.input}
              />
              <TextInput
                value={actBody}
                onChangeText={setActBody}
                placeholder="Message (optional)"
                placeholderTextColor={Colors.textDim}
                style={styles.input}
              />
            </>
          )}
          {actType === 'run_routine' && (
            <TextInput
              value={actRoutine}
              onChangeText={setActRoutine}
              placeholder="Routine name, e.g. Work mode"
              placeholderTextColor={Colors.textDim}
              style={styles.input}
            />
          )}
          {actType === 'run_mode' && (
            <TextInput
              value={actMode}
              onChangeText={setActMode}
              placeholder="Mode id, e.g. coding"
              placeholderTextColor={Colors.textDim}
              style={styles.input}
            />
          )}
          {actType === 'command' && (
            <TextInput
              value={actCommand}
              onChangeText={setActCommand}
              placeholder="Command, e.g. take a screenshot"
              placeholderTextColor={Colors.textDim}
              style={styles.input}
            />
          )}

          <View style={styles.pctRow}>
            <Text style={styles.muted}>Wait between alerts (minutes)</Text>
            <TextInput
              value={cooldownMins}
              onChangeText={setCooldownMins}
              keyboardType="numeric"
              placeholder="15"
              placeholderTextColor={Colors.textDim}
              style={[styles.input, styles.pctInput]}
            />
          </View>

          <Pressable accessibilityRole="button" onPress={save} style={styles.saveBtn}>
            <Text style={styles.saveText}>Save trigger</Text>
          </Pressable>
          {formError && <Text style={styles.formError}>{formError}</Text>}
          <Text style={styles.caption}>
            EDITH checks these every few seconds. Actions use the same safety rules as chat, so
            anything destructive still asks for your OK.
          </Text>
        </GlassCard>
      )}

      {testMsg && (
        <GlassCard style={[styles.card, {borderColor: (testMsg.ok ? Colors.teal : Colors.amber) + '55'}]}>
          <Text style={[styles.resultTitle, {color: testMsg.ok ? Colors.teal : Colors.amber}]}>
            {testMsg.title}
          </Text>
          <Text style={styles.muted}>{testMsg.text}</Text>
        </GlassCard>
      )}

      {isLoading && <ActivityIndicator color={Colors.teal} />}
      {!isLoading && triggers.length === 0 && (
        <Text style={styles.caption}>
          No triggers yet. Create one above — for example, get notified when the battery drops
          below 20%.
        </Text>
      )}

      <View style={styles.list}>
        {triggers.map(t => (
          <GlassCard key={t.id} style={styles.card}>
            <View style={styles.triggerHead}>
              <View style={styles.triggerTitleRow}>
                <Zap size={15} color={t.enabled ? Colors.teal : Colors.textDim} />
                <Text numberOfLines={1} style={styles.triggerName}>
                  {t.name}
                </Text>
              </View>
              <Switch
                value={t.enabled}
                onValueChange={() => toggle(t)}
                disabled={busy === t.id}
                trackColor={{true: Colors.teal, false: Colors.bgElevated}}
                thumbColor={Colors.textOnAccent}
              />
            </View>

            {!!t.description && <Text style={styles.muted}>{t.description}</Text>}

            <View style={styles.whenRow}>
              <Text style={styles.whenLabel}>WHEN</Text>
              <Text style={styles.whenText}>{conditionText(t.condition)}</Text>
            </View>
            <View style={styles.whenRow}>
              <Text style={styles.whenLabel}>DO</Text>
              <Text style={styles.whenText}>{actionText(t.action)}</Text>
            </View>

            <Text style={styles.caption}>
              {t.fire_count > 0
                ? `Fired ${t.fire_count}× · last ${String(t.last_fired || '').replace('T', ' ').slice(0, 16)}`
                : 'Not fired yet'}
              {t.last_result ? ` · ${t.last_result}` : ''}
            </Text>

            <View style={styles.actionsRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Test ${t.name}`}
                disabled={!!busy}
                onPress={() => test(t)}
                style={[styles.testBtn, !!busy && styles.disabled]}>
                {busy === t.id ? (
                  <ActivityIndicator size="small" color={Colors.textOnAccent} />
                ) : (
                  <Play size={14} color={Colors.textOnAccent} />
                )}
                <Text style={styles.testBtnText}>Test now</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Delete ${t.name}`}
                onPress={() => remove(t)}
                style={styles.iconBtn}>
                <Trash2 size={14} color={Colors.textMuted} />
              </Pressable>
            </View>
          </GlassCard>
        ))}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {gap: 14},
  card: {padding: 15, gap: 12},
  headRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10},
  caption: {...Typography.caption, lineHeight: 16},
  muted: {fontSize: 12.5, color: Colors.textSecondary, lineHeight: 18},
  metricRow: {flexDirection: 'row', gap: 10, flexWrap: 'wrap'},
  metric: {
    flex: 1,
    minWidth: 90,
    alignItems: 'center',
    gap: 4,
    paddingVertical: 12,
    borderRadius: Radii.md,
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  metricValue: {fontSize: 18, fontWeight: '700', color: Colors.textPrimary},
  metricLabel: {fontSize: 11, color: Colors.textMuted},
  newBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 34,
    paddingHorizontal: 12,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: Colors.borderActive,
    backgroundColor: Colors.tealGlow,
  },
  newBtnText: {fontSize: 12.5, fontWeight: '600', color: Colors.teal},
  fieldLabel: {fontSize: 11, fontWeight: '700', letterSpacing: 0.8, color: Colors.textMuted},
  chipRow: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: Radii.full,
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  chipActive: {backgroundColor: Colors.teal, borderColor: Colors.teal},
  chipText: {fontSize: 12.5, fontWeight: '600', color: Colors.textSecondary},
  chipTextActive: {color: Colors.textOnAccent},
  input: {
    minHeight: 42,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: Radii.md,
    backgroundColor: Colors.bgInput,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    color: Colors.textPrimary,
    fontSize: 13,
  },
  pctRow: {flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap'},
  pctInput: {width: 64, minHeight: 38, textAlign: 'center'},
  switchRow: {flexDirection: 'row', alignItems: 'center', gap: 8},
  saveBtn: {
    height: 42,
    borderRadius: Radii.md,
    backgroundColor: Colors.teal,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveText: {fontSize: 13, fontWeight: '700', color: Colors.textOnAccent},
  formError: {fontSize: 12, color: Colors.amber},
  resultTitle: {fontSize: 11, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase'},
  list: {gap: 12},
  triggerHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10},
  triggerTitleRow: {flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1},
  triggerName: {flex: 1, fontSize: 14.5, fontWeight: '700', color: Colors.textPrimary},
  whenRow: {flexDirection: 'row', alignItems: 'flex-start', gap: 8},
  whenLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
    color: Colors.textMuted,
    minWidth: 38,
    paddingTop: 2,
  },
  whenText: {flex: 1, fontSize: 12.5, color: Colors.textSecondary, lineHeight: 18},
  actionsRow: {flexDirection: 'row', alignItems: 'center', gap: 8},
  testBtn: {
    flex: 1,
    height: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: Radii.md,
    backgroundColor: Colors.teal,
  },
  testBtnText: {fontSize: 13, fontWeight: '700', color: Colors.textOnAccent},
  disabled: {opacity: 0.5},
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: Radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
});
import React, {useState} from 'react';
import type {LayoutChangeEvent} from 'react-native';
import {ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
  Camera,
  Clock,
  Gauge,
  Lock,
  Pause,
  Play,
  Plus,
  SkipForward,
  Terminal,
  Trash2,
  Volume1,
  VolumeX,
  Youtube,
  Zap,
} from 'lucide-react-native';
import {Colors, Radii, Typography} from '../../theme/tokens';
import {api} from '../../api/client';
import {useSystemStore} from '../../stores/systemStore';
import {RoutineItem} from '../../types';
import {GlassCard} from '../ui/GlassCard';
import {MarkdownText} from '../ui/MarkdownText';

const QUICK_ACTIONS: {label: string; command: string; Icon: any}[] = [
  {label: 'PC status', command: 'pc status', Icon: Gauge},
  {label: 'Volume 30%', command: 'set volume to 30', Icon: Volume1},
  {label: 'Mute', command: 'mute', Icon: VolumeX},
  {label: 'Play / pause', command: 'pause music', Icon: Pause},
  {label: 'Next song', command: 'next song', Icon: SkipForward},
  {label: 'Screenshot', command: 'take a screenshot', Icon: Camera},
  {label: 'YouTube', command: 'open youtube', Icon: Youtube},
  {label: 'Lock PC', command: 'lock my pc', Icon: Lock},
];

const statusColor = (s?: string | null) =>
  s === 'completed' ? Colors.lime : s === 'partial' ? Colors.amber : s ? Colors.red : Colors.textDim;

/** Automate tab: one-tap PC actions, free-text commands and multi-step routines. */
export const RoutinesPanel: React.FC = () => {
  const qc = useQueryClient();
  const isConnected = useSystemStore(s => s.isConnected);

  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{title: string; text: string; ok: boolean} | null>(null);
  const [command, setCommand] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState('');
  const [stepsText, setStepsText] = useState('');
  const [time, setTime] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [width, setWidth] = useState(0);
  const [gridW, setGridW] = useState(0);

  // Fixed column widths so an odd last item never stretches across a whole row.
  const GAP_Q = 8;
  const GAP_R = 12;
  const quickCols = gridW >= 960 ? 4 : gridW >= 560 ? 3 : 2;
  const routineCols = width >= 900 ? 3 : width >= 560 ? 2 : 1;
  const quickW = gridW ? Math.floor((gridW - GAP_Q * (quickCols - 1)) / quickCols) : undefined;
  const routineW = width ? Math.floor((width - GAP_R * (routineCols - 1)) / routineCols) : undefined;
  const onLayout = (e: LayoutChangeEvent) => {
    const w = Math.floor(e.nativeEvent.layout.width);
    if (Math.abs(w - width) > 1) setWidth(w);
  };

  const {data: routines = [], isLoading} = useQuery({
    queryKey: ['routines'],
    queryFn: () => api.getRoutines(),
    enabled: isConnected,
    refetchInterval: busy ? 2000 : 30000,
  });

  const runCommand = async (cmd: string, label?: string) => {
    if (!cmd.trim() || busy) return;
    setBusy(cmd);
    try {
      const r = await api.quickCommand(cmd.trim());
      const ok = r.status === 'completed';
      const text =
        r.summary || r.message || r.prompt ||
        (r.status === 'requires_gui_authorization' ? 'Waiting for your confirmation on screen.' : r.status);
      setResult({title: label || cmd, text: text.charAt(0).toUpperCase() + text.slice(1), ok});
    } catch {
      setResult({title: label || cmd, text: "I couldn't reach the PC just now. Is the backend running?", ok: false});
    } finally {
      setBusy(null);
    }
  };

  const runRoutine = async (r: RoutineItem) => {
    if (busy) return;
    setBusy(r.id);
    try {
      const res = await api.runRoutine(r.id);
      const lines = (res.results || []).map(
        x => `- ${x.status === 'completed' ? '✓' : x.status === 'skipped' ? '–' : '!'} **${x.step}** — ${x.summary}`,
      );
      setResult({
        title: r.name,
        text: [res.message, ...lines].join('\n'),
        ok: res.status === 'completed',
      });
    } catch {
      setResult({title: r.name, text: "The routine couldn't start. Please try again.", ok: false});
    } finally {
      setBusy(null);
      qc.invalidateQueries({queryKey: ['routines']});
    }
  };

  const deleteRoutine = async (r: RoutineItem) => {
    try {
      await api.deleteRoutine(r.id);
      qc.invalidateQueries({queryKey: ['routines']});
    } catch {}
  };

  const saveRoutine = async () => {
    const steps = stepsText.split('\n').map(s => s.trim()).filter(Boolean);
    if (!name.trim()) return setFormError('Give the routine a name.');
    if (!steps.length) return setFormError('Add at least one step (one command per line).');
    if (time && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(time.trim())) {
      return setFormError('Time must look like 09:30 (24-hour), or leave it empty.');
    }
    setFormError(null);
    try {
      await api.createRoutine({name: name.trim(), steps, schedule_time: time.trim() || null});
      setName('');
      setStepsText('');
      setTime('');
      setFormOpen(false);
      qc.invalidateQueries({queryKey: ['routines']});
    } catch (e: any) {
      setFormError(e?.message || 'Could not save the routine.');
    }
  };

  return (
    <View style={styles.wrap} onLayout={onLayout}>
      {/* Quick actions */}
      <GlassCard style={styles.card}>
        <View style={styles.headRow}>
          <Text style={Typography.h2}>Quick actions</Text>
          <Text style={styles.caption}>One tap, runs on your PC</Text>
        </View>
        <View
          style={styles.quickGrid}
          onLayout={e => {
            const w = Math.floor(e.nativeEvent.layout.width);
            if (Math.abs(w - gridW) > 1) setGridW(w);
          }}>
          {QUICK_ACTIONS.map(q => (
            <Pressable
              key={q.command}
              accessibilityRole="button"
              accessibilityLabel={q.label}
              disabled={!!busy}
              onPress={() => runCommand(q.command, q.label)}
              style={({pressed}) => [styles.quickBtn, quickW ? {width: quickW} : null, pressed && styles.pressed, busy === q.command && styles.quickBtnBusy]}>
              {busy === q.command ? (
                <ActivityIndicator size="small" color={Colors.teal} />
              ) : (
                <q.Icon size={16} color={Colors.teal} />
              )}
              <Text numberOfLines={1} style={styles.quickText}>
                {q.label}
              </Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.cmdRow}>
          <Terminal size={15} color={Colors.textMuted} />
          <TextInput
            value={command}
            onChangeText={setCommand}
            onSubmitEditing={() => {
              runCommand(command);
              setCommand('');
            }}
            placeholder="Type a command: set volume to 40, open github.com, weather in Chennai…"
            placeholderTextColor={Colors.textDim}
            accessibilityLabel="PC command"
            style={styles.cmdInput}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Run command"
            onPress={() => {
              runCommand(command);
              setCommand('');
            }}
            style={styles.runBtn}>
            <Play size={14} color={Colors.textOnAccent} />
          </Pressable>
        </View>

        {result && (
          <View style={[styles.result, {borderColor: (result.ok ? Colors.teal : Colors.amber) + '55'}]}>
            <Text style={[styles.resultTitle, {color: result.ok ? Colors.teal : Colors.amber}]}>
              {result.title}
            </Text>
            <MarkdownText text={result.text} style={styles.resultText} />
          </View>
        )}
      </GlassCard>

      {/* Routines */}
      <View style={styles.headRow}>
        <Text style={Typography.h2}>Routines</Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => setFormOpen(o => !o)}
          style={styles.newBtn}>
          <Plus size={14} color={Colors.teal} />
          <Text style={styles.newBtnText}>{formOpen ? 'Close' : 'New routine'}</Text>
        </Pressable>
      </View>

      {formOpen && (
        <GlassCard variant="featured" style={styles.card}>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder="Name, e.g. Morning setup"
            placeholderTextColor={Colors.textDim}
            style={styles.input}
          />
          <TextInput
            value={stepsText}
            onChangeText={setStepsText}
            multiline
            placeholder={'One command per line, e.g.\nopen vscode\nopen github.com\nset volume to 25\nshow my tasks'}
            placeholderTextColor={Colors.textDim}
            style={[styles.input, styles.stepsInput]}
          />
          <View style={styles.timeRow}>
            <Clock size={14} color={Colors.textMuted} />
            <TextInput
              value={time}
              onChangeText={setTime}
              placeholder="Daily at (optional) 09:00"
              placeholderTextColor={Colors.textDim}
              style={[styles.input, styles.timeInput]}
            />
            <Pressable accessibilityRole="button" onPress={saveRoutine} style={styles.saveBtn}>
              <Text style={styles.saveText}>Save routine</Text>
            </Pressable>
          </View>
          {formError && <Text style={styles.formError}>{formError}</Text>}
          <Text style={styles.caption}>
            Steps use the same safety rules as chat: anything destructive still asks for your OK.
          </Text>
        </GlassCard>
      )}

      {isLoading && <ActivityIndicator color={Colors.teal} />}
      {!isLoading && routines.length === 0 && (
        <Text style={styles.caption}>No routines yet. Create one above.</Text>
      )}

      <View style={styles.routineGrid}>
        {routines.map(r => {
          const running = busy === r.id || r.running;
          return (
            <GlassCard key={r.id} style={[styles.card, styles.routineCard, routineW ? {width: routineW} : {}]}>
              <View style={styles.routineHead}>
                <Zap size={15} color={Colors.teal} />
                <Text numberOfLines={1} style={styles.routineName}>
                  {r.name}
                </Text>
                <View style={[styles.statusDot, {backgroundColor: statusColor(r.last_status)}]} />
              </View>
              {!!r.description && <Text style={styles.muted}>{r.description}</Text>}
              <View style={styles.stepsWrap}>
                {r.steps.map((s, i) => (
                  <View key={`${r.id}-${i}`} style={styles.stepChip}>
                    <Text numberOfLines={1} style={styles.stepText}>
                      {i + 1}. {s}
                    </Text>
                  </View>
                ))}
              </View>
              <Text style={styles.caption}>
                {r.schedule_time ? `Daily at ${r.schedule_time}` : 'Run on demand'}
                {r.last_run ? ` · last run ${r.last_run.replace('T', ' ').slice(0, 16)}` : ''}
              </Text>
              <View style={styles.routineActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Run ${r.name}`}
                  disabled={!!busy}
                  onPress={() => runRoutine(r)}
                  style={[styles.runRoutineBtn, !!busy && !running && styles.disabled]}>
                  {running ? (
                    <ActivityIndicator size="small" color={Colors.textOnAccent} />
                  ) : (
                    <Play size={14} color={Colors.textOnAccent} />
                  )}
                  <Text style={styles.runRoutineText}>{running ? 'Running…' : 'Run'}</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Delete ${r.name}`}
                  onPress={() => deleteRoutine(r)}
                  style={styles.iconBtn}>
                  <Trash2 size={14} color={Colors.textMuted} />
                </Pressable>
              </View>
            </GlassCard>
          );
        })}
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
  quickGrid: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  quickBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    borderRadius: Radii.md,
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  quickBtnBusy: {borderColor: Colors.borderActive},
  pressed: {backgroundColor: Colors.bgCardHover},
  quickText: {fontSize: 12.5, fontWeight: '600', color: Colors.textPrimary, flexShrink: 1},
  cmdRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 12,
    borderRadius: Radii.md,
    backgroundColor: Colors.bgInput,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  cmdInput: {flex: 1, minWidth: 0, height: 44, color: Colors.textPrimary, fontSize: 13},
  runBtn: {
    width: 44,
    height: 44,
    borderTopRightRadius: Radii.md,
    borderBottomRightRadius: Radii.md,
    backgroundColor: Colors.teal,
    alignItems: 'center',
    justifyContent: 'center',
  },
  result: {
    gap: 6,
    padding: 12,
    borderRadius: Radii.md,
    borderWidth: 1,
    backgroundColor: Colors.bgElevated,
  },
  resultTitle: {fontSize: 11, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase'},
  resultText: {fontSize: 13, lineHeight: 19},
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
  input: {
    minHeight: 42,
    paddingHorizontal: 12,
    borderRadius: Radii.md,
    backgroundColor: Colors.bgInput,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    color: Colors.textPrimary,
    fontSize: 13,
  },
  stepsInput: {minHeight: 110, paddingTop: 10, textAlignVertical: 'top'},
  timeRow: {flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap'},
  timeInput: {flex: 1, minWidth: 140},
  saveBtn: {
    height: 42,
    paddingHorizontal: 16,
    borderRadius: Radii.md,
    backgroundColor: Colors.teal,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveText: {fontSize: 13, fontWeight: '700', color: Colors.textOnAccent},
  formError: {fontSize: 12, color: Colors.amber},
  routineGrid: {flexDirection: 'row', flexWrap: 'wrap', gap: 12},
  routineCard: {justifyContent: 'space-between'},
  routineHead: {flexDirection: 'row', alignItems: 'center', gap: 8},
  routineName: {flex: 1, fontSize: 14.5, fontWeight: '700', color: Colors.textPrimary},
  statusDot: {width: 8, height: 8, borderRadius: 4},
  stepsWrap: {flexDirection: 'row', flexWrap: 'wrap', gap: 6},
  stepChip: {
    maxWidth: '100%',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: Radii.full,
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  stepText: {fontSize: 11.5, color: Colors.textSecondary},
  routineActions: {flexDirection: 'row', alignItems: 'center', gap: 8},
  runRoutineBtn: {
    flex: 1,
    height: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: Radii.md,
    backgroundColor: Colors.teal,
  },
  runRoutineText: {fontSize: 13, fontWeight: '700', color: Colors.textOnAccent},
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

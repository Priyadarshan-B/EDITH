/**
 * One-Tap Modes: presets such as Coding, Away and I'm back.
 * Run them here, test them with a dry run, or edit the YAML file (data/modes.yaml) directly.
 */
import React, {useState} from 'react';
import {ActivityIndicator, Platform, StyleSheet, Text, TextInput, View} from 'react-native';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {Code2, Eye, Home, Play, Plus, Save, Shield, Trash2, Zap} from 'lucide-react-native';
import {Colors, Radii} from '../../theme/tokens';
import {ModeRunResult, ModeStep, OneTapMode, modesApi} from '../../api/life';
import {Btn, Card, Chip, Empty, ErrorNote, IconBtn, SectionTitle, confirmAction, kitStyles} from '../ui/Kit';

const ICONS: Record<string, any> = {code: Code2, shield: Shield, home: Home};

function describeStep(s: ModeStep): string {
  switch (s.action) {
    case 'open_app':
      return `Open ${s.app}${s.path ? ` in ${String(s.path).split(/[\\/]/).pop()}` : ''}`;
    case 'open_url':
      return `Open ${s.url}`;
    case 'open_folder':
      return `Open folder ${s.path}`;
    case 'volume':
      return `Volume ${s.level}%`;
    case 'focus':
      return `${s.minutes ?? 25}-minute focus timer${s.label ? ` (${s.label})` : ''}`;
    case 'notify':
      return `Notify: ${s.title}`;
    case 'wait':
      return `Wait ${s.seconds}s`;
    case 'command':
      return `Ask EDITH: “${s.text}”`;
    case 'routine':
      return `Run routine ${s.name}`;
    case 'media':
      return `Media ${s.key}`;
    default:
      return s.action.replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());
  }
}

const NEW_MODE_TEMPLATE = `
- id: study
  name: Study
  icon: zap
  description: Quiet room for studying.
  trigger_phrases: [study mode, start studying]
  steps:
    - action: volume
      level: 15
    - action: focus
      minutes: 50
      label: Study
`;

export const ModesPanel: React.FC = () => {
  const qc = useQueryClient();
  const q = useQuery({queryKey: ['modes'], queryFn: modesApi.list});
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{id: string; res: ModeRunResult} | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [yaml, setYaml] = useState('');
  const [yamlErr, setYamlErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const run = async (m: OneTapMode, dry: boolean) => {
    if (!dry && m.steps.some(s => s.action === 'lock')) {
      const ok = await confirmAction(`Run ${m.name}?`, 'This mode locks the PC at the end.', 'Run');
      if (!ok) return;
    }
    setBusy(m.id + (dry ? ':dry' : ''));
    setErr(null);
    try {
      const res = await modesApi.run(m.id, dry);
      setResult({id: m.id, res});
      qc.invalidateQueries({queryKey: ['modes']});
    } catch (e: any) {
      setErr(e?.message || 'Could not run the mode.');
    } finally {
      setBusy(null);
    }
  };

  const remove = async (m: OneTapMode) => {
    if (!(await confirmAction(`Delete ${m.name}?`, 'The preset is removed from modes.yaml.'))) return;
    await modesApi.remove(m.id).catch(e => setErr(e?.message));
    qc.invalidateQueries({queryKey: ['modes']});
  };

  const openEditor = async (appendTemplate = false) => {
    try {
      const r = await modesApi.raw();
      setYaml(appendTemplate ? r.yaml.replace(/\s*$/, '\n') + NEW_MODE_TEMPLATE.trimStart() : r.yaml);
      setYamlErr(null);
      setEditing(true);
    } catch (e: any) {
      setErr(e?.message || 'Could not load modes.yaml.');
    }
  };

  const saveYaml = async () => {
    setSaving(true);
    try {
      await modesApi.saveRaw(yaml);
      setEditing(false);
      setYamlErr(null);
      qc.invalidateQueries({queryKey: ['modes']});
    } catch (e: any) {
      setYamlErr(e?.message || 'That YAML could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={styles.stack}>
      <SectionTitle
        title="One-Tap Modes"
        hint='Tap to run, or just say "coding mode" / "I&apos;m leaving". Use a dry run to see the steps without doing them.'
        right={
          <View style={kitStyles.row}>
            <Btn small kind="soft" label="New mode" icon={<Plus size={13} color={Colors.cyan} />} onPress={() => openEditor(true)} />
            <Btn small kind="ghost" label="Edit YAML" onPress={() => openEditor(false)} />
          </View>
        }
      />
      <ErrorNote text={err} />
      {editing ? (
        <Card accent={Colors.teal}>
          <SectionTitle title="modes.yaml" hint={`Actions: ${Object.keys(q.data?.actions || {}).join(', ')}`} />
          <TextInput
            value={yaml}
            onChangeText={setYaml}
            multiline
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            style={styles.yaml}
            accessibilityLabel="Modes YAML"
          />
          <ErrorNote text={yamlErr} />
          <View style={[kitStyles.row, {justifyContent: 'flex-end', marginTop: 8}]}>
            <Btn kind="ghost" label="Cancel" onPress={() => setEditing(false)} />
            <Btn label="Save" icon={<Save size={14} color={Colors.textOnAccent} />} onPress={saveYaml} busy={saving} />
          </View>
        </Card>
      ) : null}
      {q.isLoading ? <ActivityIndicator color={Colors.cyan} /> : null}
      {q.data && q.data.modes.length === 0 ? <Empty text="No modes yet. Tap “New mode” to add one." /> : null}
      <View style={styles.grid}>
        {(q.data?.modes || []).map(m => {
          const Icon = ICONS[m.icon || ''] || Zap;
          const shown = result?.id === m.id ? result.res : null;
          return (
            <Card key={m.id} style={styles.modeCard} accent={Colors.teal}>
              <View style={kitStyles.row}>
                <View style={styles.iconWrap}>
                  <Icon size={18} color={Colors.cyan} />
                </View>
                <View style={{flex: 1, minWidth: 0}}>
                  <Text style={styles.modeName}>{m.name}</Text>
                  {m.description ? <Text style={kitStyles.rowSub}>{m.description}</Text> : null}
                </View>
                <IconBtn label={`Delete ${m.name}`} onPress={() => remove(m)}>
                  <Trash2 size={13} color={Colors.textMuted} />
                </IconBtn>
              </View>
              <View style={styles.steps}>
                {m.steps.map((s, i) => (
                  <Text key={i} style={styles.step}>
                    {i + 1}. {describeStep(s)}
                  </Text>
                ))}
              </View>
              {m.trigger_phrases?.length ? (
                <View style={[kitStyles.row, {marginBottom: 10}]}>
                  {m.trigger_phrases.slice(0, 3).map(p => (
                    <Chip key={p} label={`“${p}”`} />
                  ))}
                </View>
              ) : null}
              <View style={kitStyles.row}>
                <Btn
                  label="Run"
                  icon={<Play size={13} color={Colors.textOnAccent} />}
                  onPress={() => run(m, false)}
                  busy={busy === m.id}
                  small
                />
                <Btn
                  label="Dry run"
                  kind="ghost"
                  icon={<Eye size={13} color={Colors.cyan} />}
                  onPress={() => run(m, true)}
                  busy={busy === m.id + ':dry'}
                  small
                />
                {m.last_run ? (
                  <Text style={kitStyles.rowSub}>
                    Last run {new Date(m.last_run.at).toLocaleString()} · {m.last_run.status}
                  </Text>
                ) : null}
              </View>
              {shown ? (
                <View style={styles.result}>
                  <Text style={styles.resultTitle}>{shown.message}</Text>
                  {shown.results.map((r, i) => (
                    <Text
                      key={i}
                      style={[styles.step, {color: r.status === 'completed' || r.status === 'skipped' ? Colors.textSecondary : Colors.amber}]}>
                      {r.status === 'completed' ? '✓' : r.status === 'skipped' ? '•' : '!'} {r.summary}
                    </Text>
                  ))}
                </View>
              ) : null}
            </Card>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  stack: {gap: 12},
  grid: {flexDirection: 'row', flexWrap: 'wrap', gap: 12},
  modeCard: {flexGrow: 1, flexBasis: 300, minWidth: 0},
  iconWrap: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: Colors.tealGlow,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modeName: {fontSize: 15, fontWeight: '700', color: Colors.textPrimary},
  steps: {marginVertical: 10, gap: 3},
  step: {fontSize: 12.5, color: Colors.textSecondary, lineHeight: 18},
  result: {
    marginTop: 10,
    padding: 10,
    borderRadius: Radii.md,
    backgroundColor: Colors.bgInput,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    gap: 2,
  },
  resultTitle: {fontSize: 12.5, fontWeight: '700', color: Colors.cyan, marginBottom: 4},
  yaml: {
    minHeight: 280,
    maxHeight: 520,
    textAlignVertical: 'top',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontSize: 12.5,
    color: Colors.textPrimary,
    backgroundColor: Colors.bgInput,
    borderWidth: 1,
    borderColor: Colors.borderStrong,
    borderRadius: Radii.md,
    padding: 10,
  },
});

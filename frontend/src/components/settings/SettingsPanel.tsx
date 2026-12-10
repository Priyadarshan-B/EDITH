/**
 * Settings: turn each feature on or off, set wake words, backups and the Wi-Fi pairing token.
 * Values come from /api/v1/life/features (data/features.json) and /api/v1/voice/wake-words.
 */
import React, {useEffect, useState} from 'react';
import {ActivityIndicator, StyleSheet, Text, View} from 'react-native';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {DatabaseBackup, Mic, Plus, Save, X} from 'lucide-react-native';
import {Colors, Radii} from '../../theme/tokens';
import {FeatureSetting, lifeApi, timeAgo, wakeApi} from '../../api/life';
import {Btn, Card, Chip, ErrorNote, Field, IconBtn, SectionTitle, ToggleRow, kitStyles} from '../ui/Kit';

const ORDER = [
  'life_tracker',
  'notifications',
  'voice_summary',
  'status_cues',
  'screen_ocr',
  'sentry',
  'clipboard',
  'focus_tracking',
  'backups',
  'lan_token',
];

const errText = (e: any) => (e?.message ? String(e.message) : 'Could not save that setting.');

const WakeWordsCard: React.FC = () => {
  const qc = useQueryClient();
  const q = useQuery({queryKey: ['wake-words'], queryFn: wakeApi.get});
  const [phrases, setPhrases] = useState<string[]>([]);
  const [newPhrase, setNewPhrase] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (q.data) setPhrases(q.data.phrases);
  }, [q.data]);
  const save = async (changes: any) => {
    setErr(null);
    setSaved(false);
    try {
      await wakeApi.save(changes);
      qc.invalidateQueries({queryKey: ['wake-words']});
      setSaved(true);
    } catch (e) {
      setErr(errText(e));
    }
  };
  const add = () => {
    const p = newPhrase.trim().toLowerCase();
    if (p.length < 2 || phrases.includes(p)) return;
    setPhrases([...phrases, p]);
    setNewPhrase('');
  };
  const sens = q.data?.sensitivity ?? 0.6;
  return (
    <Card accent={Colors.teal}>
      <SectionTitle
        title="Wake words"
        hint="Say any of these to start talking hands-free. You can also say the command in one go: “Hey Bulbasaur, show my tasks”."
      />
      {q.isLoading ? <ActivityIndicator color={Colors.cyan} /> : null}
      <ToggleRow label="Listen for wake words" value={Boolean(q.data?.enabled)} onChange={v => save({enabled: v})} />
      <ToggleRow
        label="Wake on the name alone"
        hint="“EDITH, what's the time?” without hi / hey."
        value={Boolean(q.data?.allow_name_only)}
        onChange={v => save({allow_name_only: v})}
      />
      <View style={[kitStyles.row, {marginTop: 12}]}>
        {phrases.map(p => (
          <View key={p} style={styles.phrase}>
            <Mic size={12} color={Colors.cyan} />
            <Text style={styles.phraseText}>{p}</Text>
            <IconBtn tone="transparent" label={`Remove ${p}`} onPress={() => setPhrases(phrases.filter(x => x !== p))}>
              <X size={12} color={Colors.textMuted} />
            </IconBtn>
          </View>
        ))}
      </View>
      <View style={[kitStyles.row, {marginTop: 10}]}>
        <Field grow value={newPhrase} onChangeText={setNewPhrase} placeholder="Add a phrase (e.g. yo edith)" onSubmitEditing={add} autoCapitalize="none" />
        <Btn small kind="soft" label="Add" icon={<Plus size={13} color={Colors.cyan} />} onPress={add} />
        <Btn
          small
          label="Save phrases"
          icon={<Save size={13} color={Colors.textOnAccent} />}
          onPress={() => (phrases.length ? save({phrases}) : setErr('Keep at least one wake phrase.'))}
        />
      </View>
      <Text style={[styles.subhead, {marginTop: 14}]}>MATCHING</Text>
      <View style={kitStyles.row}>
        {[
          ['Strict', 0.3],
          ['Balanced', 0.6],
          ['Relaxed', 0.85],
        ].map(([l, v]) => (
          <Chip key={l as string} label={l as string} active={Math.abs(sens - (v as number)) < 0.12} onPress={() => save({sensitivity: v})} />
        ))}
      </View>
      {saved ? <Text style={styles.ok}>Saved. The desktop voice engine uses the new words right away.</Text> : null}
      <ErrorNote text={err} />
    </Card>
  );
};

const ListEditor: React.FC<{label: string; values: string[]; onSave: (v: string[]) => void}> = ({label, values, onSave}) => {
  const [text, setText] = useState(values.join(', '));
  useEffect(() => setText(values.join(', ')), [values]);
  return (
    <View style={{marginTop: 8}}>
      <Field label={label} value={text} onChangeText={setText} multiline style={{minHeight: 48}} />
      <View style={[kitStyles.row, {justifyContent: 'flex-end', marginTop: 6}]}>
        <Btn
          small
          kind="soft"
          label="Save list"
          onPress={() => onSave(text.split(',').map(s => s.trim().toLowerCase()).filter(Boolean))}
        />
      </View>
    </View>
  );
};

const FeatureCard: React.FC<{k: string; f: FeatureSetting; onChange: (k: string, c: Record<string, any>) => void}> = ({
  k,
  f,
  onChange,
}) => {
  const [token, setToken] = useState('');
  return (
    <View style={styles.feature}>
      <ToggleRow label={f.label} value={Boolean(f.enabled)} onChange={v => onChange(k, {enabled: v})} />
      {k === 'voice_summary' && f.enabled ? (
        <View style={[kitStyles.row, {paddingVertical: 6}]}>
          <Text style={kitStyles.rowSub}>Spoken length:</Text>
          {[25, 45, 80].map(n => (
            <Chip
              key={n}
              label={n === 25 ? 'Very short' : n === 45 ? 'Short' : 'Longer'}
              active={Number(f.max_spoken_words) === n}
              onPress={() => onChange(k, {max_spoken_words: n})}
            />
          ))}
        </View>
      ) : null}
      {k === 'screen_ocr' && f.enabled ? (
        <ToggleRow label="Send recognised text to my phone" value={Boolean(f.send_to_phone)} onChange={v => onChange(k, {send_to_phone: v})} />
      ) : null}
      {k === 'clipboard' && f.enabled ? (
        <ToggleRow
          label="Skip passwords, keys and card numbers"
          value={Boolean(f.skip_secrets)}
          onChange={v => onChange(k, {skip_secrets: v})}
        />
      ) : null}
      {k === 'focus_tracking' && f.enabled ? (
        <>
          <ListEditor label="PRODUCTIVE APPS" values={f.productive_apps || []} onSave={v => onChange(k, {productive_apps: v})} />
          <ListEditor label="DISTRACTING APPS / SITES" values={f.distracting_apps || []} onSave={v => onChange(k, {distracting_apps: v})} />
        </>
      ) : null}
      {k === 'backups' && f.enabled ? (
        <View style={[kitStyles.row, {paddingVertical: 6}]}>
          <Text style={kitStyles.rowSub}>Keep:</Text>
          {[3, 7, 14, 30].map(n => (
            <Chip key={n} label={`${n} days`} active={Number(f.keep) === n} onPress={() => onChange(k, {keep: n})} />
          ))}
        </View>
      ) : null}
      {k === 'lan_token' ? (
        <View style={{paddingVertical: 6}}>
          <Text style={kitStyles.rowSub}>
            {f.token_set || f.token ? 'A pairing token is set.' : 'No token set yet.'} Devices on Wi-Fi must send it; this PC never needs it.
          </Text>
          <View style={[kitStyles.row, {marginTop: 6}]}>
            <Field grow value={token} onChangeText={setToken} placeholder="New token (8+ characters)" secureTextEntry autoCapitalize="none" />
            <Btn
              small
              kind="soft"
              label="Set token"
              disabled={token.trim().length < 8}
              onPress={() => {
                onChange(k, {token: token.trim()});
                setToken('');
              }}
            />
          </View>
        </View>
      ) : null}
    </View>
  );
};

const BackupsCard: React.FC = () => {
  const q = useQuery({queryKey: ['backups'], queryFn: lifeApi.backups});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    try {
      const r = await lifeApi.backup();
      setMsg(`Saved ${r.file}`);
      q.refetch();
    } catch (e) {
      setMsg(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <SectionTitle
        title="Database backups"
        hint="A copy of edith.db is saved daily in data/backups. Restore by copying one back while EDITH is stopped."
        right={<Btn small label="Back up now" icon={<DatabaseBackup size={13} color={Colors.textOnAccent} />} onPress={run} busy={busy} />}
      />
      {msg ? <Text style={styles.ok}>{msg}</Text> : null}
      {(q.data || []).slice(0, 7).map(b => (
        <View key={b.name} style={kitStyles.listRow}>
          <Text style={[kitStyles.rowTitle, {flex: 1}]} numberOfLines={1}>
            {b.name}
          </Text>
          <Text style={kitStyles.rowSub}>
            {b.size_kb} KB · {timeAgo(b.created)}
          </Text>
        </View>
      ))}
    </Card>
  );
};

export const SettingsPanel: React.FC = () => {
  const qc = useQueryClient();
  const q = useQuery({queryKey: ['features'], queryFn: lifeApi.features});
  const [err, setErr] = useState<string | null>(null);
  const change = async (k: string, c: Record<string, any>) => {
    setErr(null);
    try {
      await lifeApi.setFeature(k, c);
      qc.invalidateQueries({queryKey: ['features']});
      qc.invalidateQueries({queryKey: ['desktop']});
    } catch (e) {
      setErr(errText(e));
    }
  };
  const keys = q.data ? [...ORDER.filter(k => k in q.data!), ...Object.keys(q.data).filter(k => !ORDER.includes(k))] : [];
  return (
    <View style={styles.grid}>
      <View style={styles.col}>
        <Card>
          <SectionTitle title="Features" hint="Everything runs on this PC. Turn off anything you don't want." />
          {q.isLoading ? <ActivityIndicator color={Colors.cyan} /> : null}
          {keys.map(k => (
            <FeatureCard key={k} k={k} f={q.data![k]} onChange={change} />
          ))}
          <ErrorNote text={err} />
        </Card>
      </View>
      <View style={styles.col}>
        <WakeWordsCard />
        <BackupsCard />
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  grid: {flexDirection: 'row', flexWrap: 'wrap', gap: 14, alignItems: 'flex-start'},
  col: {flexGrow: 1, flexBasis: 340, minWidth: 0, gap: 14},
  feature: {borderBottomWidth: 0},
  phrase: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingLeft: 10,
    borderRadius: Radii.full,
    backgroundColor: Colors.tealGlow,
    borderWidth: 1,
    borderColor: Colors.borderActive,
  },
  phraseText: {fontSize: 12.5, fontWeight: '600', color: Colors.textPrimary},
  subhead: {fontSize: 10, fontWeight: '700', letterSpacing: 0.8, color: Colors.textMuted, marginBottom: 6},
  ok: {fontSize: 12, color: Colors.cyan, marginTop: 8},
});

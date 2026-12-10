/**
 * Desktop tools: Screen OCR, Laptop Sentry, Focus timer, Universal search, Ask a file and Smart clipboard.
 * Each card talks to its own backend service and shows real results only.
 */
import React, {useEffect, useState} from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {
  Camera,
  ClipboardList,
  FileSearch,
  Pin,
  PinOff,
  ScanText,
  Search,
  Send,
  Sparkles,
  Square,
  Timer,
  Trash2,
} from 'lucide-react-native';
import {Colors, Radii} from '../../theme/tokens';
import {OcrResult, SearchResults, desktopApi, lifeApi, timeAgo} from '../../api/life';
import {
  Btn,
  Card,
  Chip,
  Empty,
  ErrorNote,
  Field,
  IconBtn,
  SectionTitle,
  ToggleRow,
  confirmAction,
  kitStyles,
} from '../ui/Kit';

const errText = (e: any) => (e?.message ? String(e.message) : 'Something went wrong.');

// ------------------------------------------------------------------ OCR

const OcrCard: React.FC = () => {
  const [busy, setBusy] = useState<string | null>(null);
  const [res, setRes] = useState<OcrResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [toPhone, setToPhone] = useState(true);
  const run = async (target: 'screen' | 'window') => {
    setBusy(target);
    setErr(null);
    try {
      const r = await desktopApi.ocr(target, toPhone);
      if (r.status !== 'completed') setErr(r.message || 'Could not read the screen.');
      setRes(r);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  };
  const kindColor = res?.kind === 'error' ? Colors.red : res?.kind === 'code' ? Colors.cyan : Colors.textSecondary;
  return (
    <Card accent={Colors.teal}>
      <SectionTitle
        title="Screen OCR"
        hint="Reads text, errors and code on the PC screen with Windows' built-in OCR (nothing leaves this PC)."
      />
      <ToggleRow label="Send the text to my phone" value={toPhone} onChange={setToPhone} />
      <View style={[kitStyles.row, {marginTop: 10}]}>
        <Btn label="Read screen" icon={<ScanText size={14} color={Colors.textOnAccent} />} onPress={() => run('screen')} busy={busy === 'screen'} />
        <Btn label="Active window" kind="ghost" onPress={() => run('window')} busy={busy === 'window'} />
      </View>
      <ErrorNote text={err} />
      {res?.status === 'completed' ? (
        <View style={{marginTop: 12}}>
          <View style={kitStyles.row}>
            <Chip label={res.kind || 'text'} color={kindColor} />
            <Text style={kitStyles.rowSub}>
              {res.line_count} lines · {res.chars} characters{res.sent_to_phone ? ' · sent to phone' : ''}
            </Text>
          </View>
          {res.errors && res.errors.length ? (
            <View style={styles.errorBox}>
              {res.errors.slice(0, 6).map((e, i) => (
                <Text key={i} selectable style={[kitStyles.mono, {color: Colors.red}]}>
                  {e}
                </Text>
              ))}
            </View>
          ) : null}
          <ScrollView style={styles.textBox} nestedScrollEnabled>
            <Text selectable style={kitStyles.mono}>
              {res.text || 'No text found on screen.'}
            </Text>
          </ScrollView>
        </View>
      ) : null}
    </Card>
  );
};

// ------------------------------------------------------------------ Sentry

const SentryCard: React.FC = () => {
  const qc = useQueryClient();
  const q = useQuery({queryKey: ['desktop', 'sentry'], queryFn: desktopApi.sentry, refetchInterval: 4000});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const s = q.data;
  const toggle = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await desktopApi.sentryAction(s?.running ? 'stop' : 'start');
      if (r.message) setMsg(r.message);
      qc.invalidateQueries({queryKey: ['desktop', 'sentry']});
    } catch (e) {
      setMsg(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const setOpt = async (changes: Record<string, any>) => {
    await lifeApi.setFeature('sentry', changes).catch(e => setMsg(errText(e)));
    qc.invalidateQueries({queryKey: ['desktop', 'sentry']});
    qc.invalidateQueries({queryKey: ['features']});
  };
  const sens = Number(s?.settings?.sensitivity ?? 0.6);
  return (
    <Card accent={s?.running ? Colors.red : Colors.borderStrong}>
      <SectionTitle
        title="Laptop Sentry"
        hint="Watches the webcam for movement while you're away and alerts your phone at once."
        right={
          <View style={[styles.pill, {backgroundColor: s?.running ? Colors.redDim : Colors.bgInput}]}>
            <View style={[styles.pillDot, {backgroundColor: s?.running ? Colors.red : Colors.textDim}]} />
            <Text style={[styles.pillText, {color: s?.running ? Colors.red : Colors.textMuted}]}>
              {s?.running ? 'WATCHING' : 'OFF'}
            </Text>
          </View>
        }
      />
      <View style={kitStyles.row}>
        <Btn
          label={s?.running ? 'Stop sentry' : 'Start sentry'}
          kind={s?.running ? 'danger' : 'primary'}
          icon={s?.running ? <Square size={13} color={Colors.red} /> : <Camera size={14} color={Colors.textOnAccent} />}
          onPress={toggle}
          busy={busy}
        />
        {s ? (
          <Text style={kitStyles.rowSub}>
            {s.alerts} alert{s.alerts === 1 ? '' : 's'}
            {s.last_alert ? ` · last ${timeAgo(s.last_alert)}` : ''}
            {s.running ? ` · ${s.frames} frames checked` : ''}
          </Text>
        ) : null}
      </View>
      {msg ? <Text style={styles.note}>{msg}</Text> : null}
      {s?.last_error ? <ErrorNote text={s.last_error} /> : null}
      <Text style={[styles.subhead, {marginTop: 12}]}>SENSITIVITY</Text>
      <View style={kitStyles.row}>
        {[
          ['Low', 0.35],
          ['Medium', 0.6],
          ['High', 0.85],
        ].map(([l, v]) => (
          <Chip key={l as string} label={l as string} active={Math.abs(sens - (v as number)) < 0.1} onPress={() => setOpt({sensitivity: v})} />
        ))}
      </View>
      <Text style={[styles.subhead, {marginTop: 12}]}>PRIVACY</Text>
      <ToggleRow
        label="Save snapshots on this PC"
        hint={`Kept for ${s?.settings?.keep_snapshots_days ?? 3} days in data/sentry, then deleted.`}
        value={Boolean(s?.settings?.save_snapshots)}
        onChange={v => setOpt({save_snapshots: v})}
      />
      <ToggleRow
        label="Let my phone view snapshots"
        hint="Off by default: alerts say what happened without sending a picture."
        value={Boolean(s?.settings?.send_snapshot_to_phone)}
        onChange={v => setOpt({send_snapshot_to_phone: v})}
      />
    </Card>
  );
};

// ------------------------------------------------------------------ Focus

const FocusCard: React.FC = () => {
  const qc = useQueryClient();
  const q = useQuery({queryKey: ['desktop', 'focus'], queryFn: desktopApi.focus, refetchInterval: 30000});
  const [label, setLabel] = useState('Focus');
  const [err, setErr] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const cur = q.data?.current;
  useEffect(() => {
    if (!cur) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [cur]);
  const remaining = cur ? Math.max(0, Math.round((new Date(cur.ends_at).getTime() - now) / 1000)) : 0;
  const mm = String(Math.floor(remaining / 60)).padStart(2, '0');
  const ss = String(remaining % 60).padStart(2, '0');
  const start = async (minutes: number) => {
    try {
      await desktopApi.startFocus(minutes, label.trim() || 'Focus');
      qc.invalidateQueries({queryKey: ['desktop', 'focus']});
    } catch (e) {
      setErr(errText(e));
    }
  };
  const stop = async () => {
    await desktopApi.stopFocus().catch(e => setErr(errText(e)));
    qc.invalidateQueries({queryKey: ['desktop', 'focus']});
    qc.invalidateQueries({queryKey: ['life']});
  };
  const st = q.data?.stats_7d;
  return (
    <Card accent={cur ? Colors.cyan : undefined}>
      <SectionTitle title="Focus timer" hint="Focus minutes count as productive hours on the dashboard." />
      {cur ? (
        <View style={styles.focusRow}>
          <Text style={styles.focusTime}>
            {mm}:{ss}
          </Text>
          <View style={{flex: 1}}>
            <Text style={kitStyles.rowTitle}>{cur.label}</Text>
            <Text style={kitStyles.rowSub}>
              {cur.planned_minutes} min session · {cur.distractions} distraction{cur.distractions === 1 ? '' : 's'}
            </Text>
          </View>
          <Btn label="Stop" kind="danger" small onPress={stop} />
        </View>
      ) : (
        <View style={kitStyles.row}>
          <Field value={label} onChangeText={setLabel} placeholder="Label" style={{width: 140}} />
          {[15, 25, 50].map(m => (
            <Btn key={m} label={`${m} min`} kind={m === 25 ? 'primary' : 'soft'} small icon={m === 25 ? <Timer size={13} color={Colors.textOnAccent} /> : undefined} onPress={() => start(m)} />
          ))}
        </View>
      )}
      {st ? (
        <Text style={[kitStyles.rowSub, {marginTop: 10}]}>
          Last 7 days: {st.sessions} sessions · {st.completed} completed · {Math.round(st.minutes)} min focused
        </Text>
      ) : null}
      <ErrorNote text={err} />
    </Card>
  );
};

// ------------------------------------------------------------------ Search

const GROUP_LABELS: Record<string, string> = {
  apps: 'Apps',
  files: 'Files',
  chats: 'Chats',
  journal: 'Journal',
  transactions: 'Money',
  tasks: 'Tasks',
  memories: 'Memories',
  clipboard: 'Clipboard',
};

function resultLine(group: string, r: any): {title: string; sub?: string} {
  switch (group) {
    case 'apps':
      return {title: r.name, sub: 'Start menu'};
    case 'files':
      return {title: r.name, sub: r.path};
    case 'chats':
      return {title: r.snippet, sub: `${r.role} · ${timeAgo(r.at)}`};
    case 'journal':
      return {title: r.snippet, sub: r.category};
    case 'transactions':
      return {title: `${r.description || r.category} · ₹${r.amount}`, sub: r.occurred_at?.slice(0, 10)};
    case 'tasks':
      return {title: r.title, sub: r.status};
    case 'memories':
      return {title: r.text};
    case 'clipboard':
      return {title: r.snippet, sub: r.kind};
    default:
      return {title: JSON.stringify(r).slice(0, 80)};
  }
}

const SearchCard: React.FC = () => {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<SearchResults | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const go = async () => {
    if (q.trim().length < 2) return;
    setBusy(true);
    setErr(null);
    try {
      setRes(await desktopApi.search(q.trim()));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <SectionTitle title="Universal search" hint="Apps, files, chats, journal, money, tasks, memories and clipboard in one place." />
      <View style={kitStyles.row}>
        <Field grow value={q} onChangeText={setQ} placeholder="Search everything…" onSubmitEditing={go} returnKeyType="search" />
        <Btn label="Search" icon={<Search size={14} color={Colors.textOnAccent} />} onPress={go} busy={busy} />
      </View>
      <ErrorNote text={err} />
      {res ? (
        res.total === 0 ? (
          <Empty text={`Nothing found for “${res.query}”.`} />
        ) : (
          Object.entries(res.results).map(([group, items]) => (
            <View key={group} style={{marginTop: 10}}>
              <Text style={styles.subhead}>{(GROUP_LABELS[group] || group).toUpperCase()}</Text>
              {items.slice(0, 6).map((r, i) => {
                const line = resultLine(group, r);
                return (
                  <View key={i} style={styles.resultRow}>
                    <Text style={kitStyles.rowTitle} numberOfLines={2} selectable>
                      {line.title}
                    </Text>
                    {line.sub ? (
                      <Text style={kitStyles.rowSub} numberOfLines={1} selectable>
                        {line.sub}
                      </Text>
                    ) : null}
                  </View>
                );
              })}
            </View>
          ))
        )
      ) : null}
    </Card>
  );
};

// ------------------------------------------------------------------ Files

const FileAskCard: React.FC = () => {
  const [path, setPath] = useState('');
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [ans, setAns] = useState<{name: string; type: string; pages?: number; answer: string} | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const ask = async () => {
    if (path.trim().length < 3) return setErr('Paste the full path of a PDF, Word or code file.');
    setBusy(true);
    setErr(null);
    setAns(null);
    try {
      setAns(await desktopApi.askFile(path.trim().replace(/^"|"$/g, ''), question.trim() || undefined));
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <SectionTitle title="Ask a file" hint="Summarise or question a PDF, Word document or code file inside your allowed folders." />
      <Field value={path} onChangeText={setPath} placeholder="C:\Users\you\Documents\report.pdf" autoCapitalize="none" />
      <View style={[kitStyles.row, {marginTop: 8}]}>
        <Field grow value={question} onChangeText={setQuestion} placeholder="Question (empty = summary)" onSubmitEditing={ask} />
        <Btn label="Ask" icon={<FileSearch size={14} color={Colors.textOnAccent} />} onPress={ask} busy={busy} />
      </View>
      <ErrorNote text={err} />
      {ans ? (
        <View style={styles.answer}>
          <Text style={kitStyles.rowSub}>
            {ans.name} · {ans.type}
            {ans.pages ? ` · ${ans.pages} pages` : ''}
          </Text>
          <Text selectable style={styles.answerText}>
            {ans.answer}
          </Text>
        </View>
      ) : null}
    </Card>
  );
};

// ------------------------------------------------------------------ Clipboard

const ClipboardCard: React.FC = () => {
  const qc = useQueryClient();
  const q = useQuery({queryKey: ['desktop', 'clipboard'], queryFn: desktopApi.clipboard});
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({queryKey: ['desktop', 'clipboard']});
  const enable = async (v: boolean) => {
    await lifeApi.setFeature('clipboard', {enabled: v}).catch(e => setErr(errText(e)));
    refresh();
    qc.invalidateQueries({queryKey: ['features']});
  };
  const send = async () => {
    if (!text.trim()) return;
    setBusy('send');
    try {
      await desktopApi.sendClip(text);
      setText('');
      refresh();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  };
  const act = async (id: string, fn: () => Promise<any>) => {
    setBusy(id);
    try {
      await fn();
      refresh();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card>
      <SectionTitle title="Smart clipboard" hint="Keeps what you copy on the PC (passwords and keys are skipped). Send text from here to the PC clipboard." />
      <ToggleRow label="Save what I copy on the PC" value={Boolean(q.data?.enabled)} onChange={enable} />
      <View style={[kitStyles.row, {marginTop: 10}]}>
        <Field grow value={text} onChangeText={setText} placeholder="Text to put on the PC clipboard" />
        <Btn label="Send to PC" icon={<Send size={14} color={Colors.textOnAccent} />} onPress={send} busy={busy === 'send'} />
      </View>
      <ErrorNote text={err} />
      {q.data && q.data.items.length === 0 ? <Empty text="Nothing saved yet." /> : null}
      {(q.data?.items || []).slice(0, 25).map(c => (
        <View key={c.id} style={[kitStyles.listRow, {alignItems: 'flex-start'}]}>
          <ClipboardList size={15} color={c.kind === 'code' ? Colors.cyan : c.kind === 'link' ? Colors.sky : Colors.textMuted} />
          <View style={{flex: 1, minWidth: 0}}>
            <Text selectable numberOfLines={4} style={c.kind === 'code' ? kitStyles.mono : styles.clipText}>
              {c.content}
            </Text>
            {c.summary ? <Text style={[styles.note, {color: Colors.textSecondary}]}>{c.summary}</Text> : null}
            <Text style={kitStyles.rowSub}>
              {c.kind} · from {c.origin} · {timeAgo(c.created_at)}
            </Text>
          </View>
          <IconBtn label="Explain or summarise" onPress={() => act(c.id, () => desktopApi.summarizeClip(c.id))}>
            <Sparkles size={13} color={busy === c.id ? Colors.textDim : Colors.cyan} />
          </IconBtn>
          <IconBtn label={c.pinned ? 'Unpin' : 'Pin'} onPress={() => act(c.id, () => desktopApi.pinClip(c.id, !c.pinned))}>
            {c.pinned ? <PinOff size={13} color={Colors.amber} /> : <Pin size={13} color={Colors.textMuted} />}
          </IconBtn>
          <IconBtn
            label="Delete"
            onPress={async () => {
              if (await confirmAction('Delete item?', 'Remove this clipboard entry?')) act(c.id, () => desktopApi.deleteClip(c.id));
            }}>
            <Trash2 size={13} color={Colors.textMuted} />
          </IconBtn>
        </View>
      ))}
    </Card>
  );
};

export const DesktopToolsPanel: React.FC = () => (
  <View style={styles.grid}>
    <View style={styles.col}>
      <OcrCard />
      <FocusCard />
      <SearchCard />
    </View>
    <View style={styles.col}>
      <SentryCard />
      <FileAskCard />
      <ClipboardCard />
    </View>
  </View>
);

const styles = StyleSheet.create({
  grid: {flexDirection: 'row', flexWrap: 'wrap', gap: 14, alignItems: 'flex-start'},
  col: {flexGrow: 1, flexBasis: 340, minWidth: 0, gap: 14},
  note: {marginTop: 8, fontSize: 12, color: Colors.cyan, lineHeight: 17},
  subhead: {fontSize: 10, fontWeight: '700', letterSpacing: 0.8, color: Colors.textMuted, marginBottom: 6},
  textBox: {
    maxHeight: 280,
    marginTop: 8,
    padding: 10,
    borderRadius: Radii.md,
    backgroundColor: Colors.bgInput,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  errorBox: {
    marginTop: 8,
    padding: 10,
    borderRadius: Radii.md,
    backgroundColor: Colors.redDim,
    gap: 2,
  },
  pill: {flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 4, borderRadius: Radii.full},
  pillDot: {width: 7, height: 7, borderRadius: 4},
  pillText: {fontSize: 10.5, fontWeight: '800', letterSpacing: 0.8},
  focusRow: {flexDirection: 'row', alignItems: 'center', gap: 14},
  focusTime: {fontSize: 34, fontWeight: '300', color: Colors.cyan, letterSpacing: -1, fontVariant: ['tabular-nums']},
  resultRow: {paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.borderSubtle},
  answer: {marginTop: 10, padding: 12, borderRadius: Radii.md, backgroundColor: Colors.bgInput, gap: 6},
  answerText: {fontSize: 13, color: Colors.textPrimary, lineHeight: 20},
  clipText: {fontSize: 13, color: Colors.textPrimary, lineHeight: 18},
});

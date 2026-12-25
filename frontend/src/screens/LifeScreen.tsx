/**
 * Life: money, habits, tasks & reminders, goals, journal and the notification inbox.
 * Everything here is read from and written to EDITH's SQLite database through /api/v1/life.
 * The "Tell EDITH" bar uses the same language understanding as chat and voice.
 */
import React, {useCallback, useMemo, useState} from 'react';
import {ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View} from 'react-native';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {
  Bell,
  BookOpen,
  Check,
  CheckCircle2,
  Circle,
  Flame,
  ListTodo,
  Pencil,
  Plus,
  Send,
  Target,
  Trash2,
  Wallet,
} from 'lucide-react-native';

import {ChartPalette, Colors, Layout, Radii} from '../theme/tokens';
import {useResponsiveLayout} from '../theme/styles';
import {
  Goal,
  HabitToday,
  LifeNotification,
  Transaction,
  fmtMoney,
  lifeApi,
  shortDateTime,
  timeAgo,
} from '../api/life';
import {
  Btn,
  Card,
  Chip,
  Empty,
  ErrorNote,
  Field,
  IconBtn,
  ProgressBar,
  SectionTitle,
  Stat,
  confirmAction,
  kitStyles,
} from '../components/ui/Kit';

export type LifeTab = 'money' | 'habits' | 'tasks' | 'goals' | 'journal' | 'inbox';

const TABS: {key: LifeTab; label: string; icon: any}[] = [
  {key: 'money', label: 'Money', icon: Wallet},
  {key: 'habits', label: 'Habits', icon: Flame},
  {key: 'tasks', label: 'Tasks', icon: ListTodo},
  {key: 'goals', label: 'Goals', icon: Target},
  {key: 'journal', label: 'Journal', icon: BookOpen},
  {key: 'inbox', label: 'Inbox', icon: Bell},
];

const num = (v: number | null | undefined) => String(Math.round((v || 0) * 100) / 100);

const fmtMethod = (m: string) =>
  ({upi: 'UPI', card: 'Card', cash: 'Cash', netbanking: 'Net banking', wallet: 'Wallet', bank: 'Bank transfer'} as Record<string, string>)[
    m.toLowerCase()
  ] || m.charAt(0).toUpperCase() + m.slice(1);

const errText = (e: any) => (e?.message ? String(e.message) : 'Something went wrong. Please try again.');

// ------------------------------------------------------------------ "Tell EDITH" bar

const TellEdith: React.FC<{placeholder: string}> = ({placeholder}) => {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [reply, setReply] = useState<string | null>(null);
  const m = useMutation({
    mutationFn: (t: string) => lifeApi.command(t),
    onSuccess: res => {
      setReply(res.reply);
      if (res.handled) {
        setText('');
        qc.invalidateQueries({queryKey: ['life']});
      }
    },
    onError: e => setReply(errText(e)),
  });
  const send = () => text.trim() && m.mutate(text.trim());
  return (
    <Card style={styles.tellCard} accent={Colors.teal}>
      <View style={styles.tellRow}>
        <Field
          grow
          value={text}
          onChangeText={setText}
          placeholder={placeholder}
          onSubmitEditing={send}
          returnKeyType="send"
          accessibilityLabel="Tell EDITH"
        />
        <Btn label="Tell EDITH" icon={<Send size={14} color={Colors.textOnAccent} />} onPress={send} busy={m.isPending} />
      </View>
      {reply ? (
        <Text style={styles.tellReply} selectable>
          {reply}
        </Text>
      ) : null}
    </Card>
  );
};

// ------------------------------------------------------------------ money

const PERIODS = [
  {key: 'today', label: 'Today'},
  {key: 'week', label: 'This week'},
  {key: 'month', label: 'This month'},
] as const;

const TxRow: React.FC<{tx: Transaction}> = ({tx}) => {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState(String(tx.amount));
  const [desc, setDesc] = useState(tx.description || '');
  const [err, setErr] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({queryKey: ['life']});
  const save = async () => {
    const v = parseFloat(amount.replace(/[,₹\s]/g, ''));
    if (!v || v <= 0) return setErr('Enter an amount above zero.');
    try {
      await lifeApi.updateTransaction(tx.id, {amount: v, description: desc.trim() || null});
      setEditing(false);
      setErr(null);
      refresh();
    } catch (e) {
      setErr(errText(e));
    }
  };
  const remove = async () => {
    if (!(await confirmAction('Delete transaction?', `${fmtMoney(tx.amount)} — ${tx.description || tx.category}`))) return;
    try {
      await lifeApi.deleteTransaction(tx.id);
      refresh();
    } catch (e) {
      setErr(errText(e));
    }
  };
  const sign = tx.kind === 'income' ? '+' : tx.kind === 'transfer' ? '⇄ ' : '−';
  const color = tx.kind === 'income' ? Colors.lime : tx.kind === 'transfer' ? Colors.sky : Colors.textPrimary;
  return (
    <View>
      <View style={kitStyles.listRow}>
        <View style={{flex: 1, minWidth: 0}}>
          <Text style={kitStyles.rowTitle} numberOfLines={1}>
            {tx.description || tx.category}
          </Text>
          <Text style={kitStyles.rowSub} numberOfLines={1}>
            {tx.category}
            {tx.method ? ` · ${fmtMethod(tx.method)}` : ''} · {shortDateTime(tx.occurred_at)}
            {tx.recurring_id ? ' · repeats' : ''}
          </Text>
        </View>
        <Text style={[styles.txAmount, {color}]}>
          {sign}
          {fmtMoney(tx.amount)}
        </Text>
        <IconBtn label="Edit transaction" onPress={() => setEditing(v => !v)}>
          <Pencil size={14} color={Colors.textSecondary} />
        </IconBtn>
        <IconBtn label="Delete transaction" onPress={remove}>
          <Trash2 size={14} color={Colors.red} />
        </IconBtn>
      </View>
      {editing ? (
        <View style={[kitStyles.row, {paddingVertical: 8}]}>
          <Field value={amount} onChangeText={setAmount} keyboardType="decimal-pad" style={{width: 110}} label="AMOUNT" />
          <Field grow value={desc} onChangeText={setDesc} label="DESCRIPTION" />
          <Btn label="Save" small onPress={save} style={{alignSelf: 'flex-end'}} />
        </View>
      ) : null}
      <ErrorNote text={err} />
    </View>
  );
};

const AddTransaction: React.FC = () => {
  const qc = useQueryClient();
  const [kind, setKind] = useState<'expense' | 'income' | 'transfer'>('expense');
  const [amount, setAmount] = useState('');
  const [desc, setDesc] = useState('');
  const [method, setMethod] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const add = async () => {
    const v = parseFloat(amount.replace(/[,₹\s]/g, ''));
    if (!v || v <= 0) return setMsg('Enter an amount above zero.');
    if (!desc.trim()) return setMsg('Add what it was for, e.g. "coffee" or "salary".');
    setBusy(true);
    try {
      const res = await lifeApi.addTransaction({kind, amount: v, description: desc.trim(), method: method.trim() || null});
      setAmount('');
      setDesc('');
      setMethod('');
      setMsg(res.warnings?.length ? res.warnings.join(' ') : `Saved under ${res.transaction.category}.`);
      qc.invalidateQueries({queryKey: ['life']});
    } catch (e) {
      setMsg(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <SectionTitle title="Add a transaction" hint="Category is picked for you from the description." />
      <View style={[kitStyles.row, {marginBottom: 8}]}>
        {(['expense', 'income', 'transfer'] as const).map(k => (
          <Chip key={k} label={k[0].toUpperCase() + k.slice(1)} active={kind === k} onPress={() => setKind(k)} />
        ))}
      </View>
      <View style={kitStyles.row}>
        <Field value={amount} onChangeText={setAmount} placeholder="₹ amount" keyboardType="decimal-pad" style={{width: 120}} />
        <Field grow value={desc} onChangeText={setDesc} placeholder="What for? (coffee, petrol, salary…)" />
        <Field value={method} onChangeText={setMethod} placeholder="Method (UPI, card…)" style={{width: 150}} />
        <Btn label="Add" icon={<Plus size={14} color={Colors.textOnAccent} />} onPress={add} busy={busy} />
      </View>
      {msg ? <Text style={styles.note}>{msg}</Text> : null}
    </Card>
  );
};

const Budgets: React.FC = () => {
  const qc = useQueryClient();
  const {data} = useQuery({queryKey: ['life', 'budgets'], queryFn: lifeApi.budgets});
  const [cat, setCat] = useState('');
  const [limit, setLimit] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const add = async () => {
    const v = parseFloat(limit.replace(/[,₹\s]/g, ''));
    if (!v || v <= 0) return setErr('Enter a monthly limit above zero.');
    try {
      await lifeApi.setBudget(cat.trim().toLowerCase() || 'total', v);
      setCat('');
      setLimit('');
      setErr(null);
      qc.invalidateQueries({queryKey: ['life']});
    } catch (e) {
      setErr(errText(e));
    }
  };
  const remove = async (c: string) => {
    if (!(await confirmAction('Remove budget?', `Stop tracking the ${c} budget?`, 'Remove'))) return;
    await lifeApi.deleteBudget(c).catch(e => setErr(errText(e)));
    qc.invalidateQueries({queryKey: ['life']});
  };
  return (
    <Card>
      <SectionTitle title="Monthly budgets" hint="You get a warning at 80% and when a budget runs out." />
      {(data || []).length === 0 ? <Empty text="No budgets yet. Leave the category empty for an overall budget." /> : null}
      {(data || []).map(b => {
        const color = b.percent >= 100 ? Colors.red : b.percent >= 80 ? Colors.amber : Colors.teal;
        return (
          <View key={b.category} style={{paddingVertical: 8}}>
            <View style={kitStyles.row}>
              <Text style={[kitStyles.rowTitle, {flex: 1}]}>{b.category === 'total' ? 'Overall' : b.category}</Text>
              <Text style={kitStyles.rowSub}>
                {fmtMoney(b.spent)} of {fmtMoney(b.limit)} · {b.remaining >= 0 ? `${fmtMoney(b.remaining)} left` : `${fmtMoney(-b.remaining)} over`}
              </Text>
              <IconBtn label={`Remove ${b.category} budget`} onPress={() => remove(b.category)}>
                <Trash2 size={13} color={Colors.textMuted} />
              </IconBtn>
            </View>
            <View style={{marginTop: 6}}>
              <ProgressBar percent={b.percent} color={color} />
            </View>
          </View>
        );
      })}
      <View style={[kitStyles.row, {marginTop: 8}]}>
        <Field value={cat} onChangeText={setCat} placeholder="Category (empty = overall)" style={{width: 190}} />
        <Field value={limit} onChangeText={setLimit} placeholder="₹ per month" keyboardType="decimal-pad" style={{width: 120}} />
        <Btn label="Set budget" kind="soft" onPress={add} />
      </View>
      <ErrorNote text={err} />
    </Card>
  );
};

const MoneyTab: React.FC<{wide: boolean}> = ({wide}) => {
  const [period, setPeriod] = useState<'today' | 'week' | 'month'>('month');
  const dash = useQuery({queryKey: ['life', 'dashboard'], queryFn: lifeApi.dashboard});
  const txs = useQuery({queryKey: ['life', 'transactions', period], queryFn: () => lifeApi.transactions(period, undefined, 80)});
  const totals = dash.data?.money[period];
  const trend = dash.data?.money.trend_7 || [];
  const maxTrend = Math.max(1, ...trend.map(t => t.expense));
  const cats = totals?.by_category || [];
  const catTotal = cats.reduce((a, c) => a + c.amount, 0) || 1;

  return (
    <View style={styles.stack}>
      <View style={kitStyles.row}>
        {PERIODS.map(p => (
          <Chip key={p.key} label={p.label} active={period === p.key} onPress={() => setPeriod(p.key)} />
        ))}
      </View>
      <View style={[styles.grid, wide && styles.gridWide]}>
        <Card style={wide ? styles.half : undefined} accent={Colors.teal}>
          <View style={[kitStyles.row, {alignItems: 'flex-start'}]}>
            <Stat label="SPENT" value={fmtMoney(totals?.expense)} color={Colors.textPrimary} sub={totals?.label} />
            <Stat label="INCOME" value={fmtMoney(totals?.income)} color={Colors.lime} />
            <Stat
              label="NET"
              value={fmtMoney(totals?.net)}
              color={(totals?.net || 0) < 0 ? Colors.sky : Colors.lime}
              sub={`${totals?.count || 0} ${totals?.count === 1 ? 'entry' : 'entries'}`}
            />
          </View>
          <Text style={[styles.miniLabel, {marginTop: 14}]}>SPENDING · LAST 7 DAYS</Text>
          <View style={styles.bars}>
            {trend.map(t => (
              <View key={t.date} style={styles.barCol}>
                <Text style={styles.barValue} numberOfLines={1}>
                  {t.expense ? fmtMoney(t.expense).replace('₹', '') : ''}
                </Text>
                <View style={[styles.bar, {height: Math.max(3, (t.expense / maxTrend) * 90)}]} />
                <Text style={styles.barLabel}>{t.label}</Text>
              </View>
            ))}
          </View>
        </Card>
        <Card style={wide ? styles.half : undefined}>
          <SectionTitle title="Where it went" hint={totals ? `Spending by category, ${totals.label}` : undefined} />
          {cats.length === 0 ? <Empty text="No spending in this period yet." /> : null}
          {cats.map((c, i) => (
            <View key={c.category} style={{paddingVertical: 6}}>
              <View style={kitStyles.row}>
                <View style={[styles.dot, {backgroundColor: ChartPalette[i % ChartPalette.length]}]} />
                <Text style={[kitStyles.rowTitle, {flex: 1}]}>{c.category}</Text>
                <Text style={kitStyles.rowSub}>
                  {fmtMoney(c.amount)} · {Math.round((100 * c.amount) / catTotal)}%
                </Text>
              </View>
              <View style={{marginTop: 5}}>
                <ProgressBar percent={(100 * c.amount) / catTotal} color={ChartPalette[i % ChartPalette.length]} height={5} />
              </View>
            </View>
          ))}
        </Card>
      </View>
      <AddTransaction />
      <View style={[styles.grid, wide && styles.gridWide]}>
        <Card style={wide ? styles.half : undefined}>
          <SectionTitle title="Transactions" hint={PERIODS.find(p => p.key === period)?.label} />
          {txs.isLoading ? <ActivityIndicator color={Colors.cyan} /> : null}
          {txs.data && txs.data.length === 0 ? <Empty text="Nothing recorded in this period." /> : null}
          {(txs.data || []).map(tx => (
            <TxRow key={tx.id} tx={tx} />
          ))}
        </Card>
        <View style={[wide ? styles.half : undefined, {gap: 12}]}>
          <Budgets />
        </View>
      </View>
    </View>
  );
};

// ------------------------------------------------------------------ habits

const HabitCard: React.FC<{h: HabitToday}> = ({h}) => {
  const qc = useQueryClient();
  const [err, setErr] = useState<string | null>(null);
  const step = h.unit === 'hours' ? 0.5 : h.unit === 'minutes' ? 15 : h.unit === 'pages' ? 5 : 1;
  const log = async (amount: number) => {
    try {
      await lifeApi.logHabit(h.id, amount);
      qc.invalidateQueries({queryKey: ['life']});
    } catch (e) {
      setErr(errText(e));
    }
  };
  const remove = async () => {
    if (!(await confirmAction('Delete habit?', `"${h.name}" and all its history will be removed.`))) return;
    await lifeApi.deleteHabit(h.id).catch(e => setErr(errText(e)));
    qc.invalidateQueries({queryKey: ['life']});
  };
  const color = h.status === 'completed' ? Colors.lime : h.percent > 0 ? Colors.teal : Colors.textDim;
  return (
    <Card style={styles.habitCard}>
      <View style={kitStyles.row}>
        <View style={{flex: 1, minWidth: 0}}>
          <Text style={kitStyles.rowTitle} numberOfLines={1}>
            {h.name}
          </Text>
          <Text style={kitStyles.rowSub}>
            {num(h.today)} / {h.daily_target} {h.unit} today
            {h.reminder_time ? ` · reminder ${h.reminder_time}` : ''}
          </Text>
        </View>
        {h.streak > 0 ? (
          <View style={styles.streak}>
            <Flame size={13} color={Colors.amber} />
            <Text style={styles.streakText}>{h.streak}</Text>
          </View>
        ) : null}
        <IconBtn label={`Delete ${h.name}`} onPress={remove}>
          <Trash2 size={13} color={Colors.textMuted} />
        </IconBtn>
      </View>
      <View style={{marginVertical: 10}}>
        <ProgressBar percent={h.percent} color={color} height={7} />
      </View>
      <View style={kitStyles.row}>
        <Text style={[styles.habitStatus, {color}]}>{h.status === 'completed' ? 'Done for today' : `${h.percent}%`}</Text>
        <View style={{flex: 1}} />
        <Btn small kind="soft" label={`+${step} ${h.unit}`} onPress={() => log(step)} />
      </View>
      <ErrorNote text={err} />
    </Card>
  );
};

const HabitsTab: React.FC<{wide: boolean}> = ({wide}) => {
  const qc = useQueryClient();
  const habits = useQuery({queryKey: ['life', 'habits'], queryFn: lifeApi.habits});
  const [period, setPeriod] = useState<'week' | 'month'>('week');
  const report = useQuery({queryKey: ['life', 'habit-report', period], queryFn: () => lifeApi.habitReport(period)});
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('times');
  const [target, setTarget] = useState('1');
  const [time, setTime] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const create = async () => {
    const t = parseFloat(target);
    if (!name.trim()) return setErr('Give the habit a name.');
    if (!t || t <= 0) return setErr('Daily target must be above zero.');
    if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return setErr('Reminder time looks like 07:30 (24-hour).');
    try {
      await lifeApi.createHabit({name: name.trim(), unit: unit.trim() || 'times', daily_target: t, reminder_time: time || null});
      setName('');
      setTime('');
      setErr(null);
      qc.invalidateQueries({queryKey: ['life']});
    } catch (e) {
      setErr(errText(e));
    }
  };
  return (
    <View style={styles.stack}>
      {habits.data && habits.data.length === 0 ? (
        <Card>
          <Empty text='No habits yet. Say "studied 2 hours" or "completed my workout" and EDITH starts tracking, or create one below.' />
        </Card>
      ) : null}
      <View style={[styles.grid, styles.gridWide]}>
        {(habits.data || []).map(h => (
          <View key={h.id} style={wide ? styles.third : styles.full}>
            <HabitCard h={h} />
          </View>
        ))}
      </View>
      <Card>
        <SectionTitle
          title="Consistency"
          hint={report.data ? `${report.data.overall}% of daily targets met ${report.data.label}` : undefined}
          right={
            <View style={kitStyles.row}>
              <Chip label="Week" active={period === 'week'} onPress={() => setPeriod('week')} />
              <Chip label="Month" active={period === 'month'} onPress={() => setPeriod('month')} />
            </View>
          }
        />
        {(report.data?.habits || []).length === 0 ? <Empty text="Log a habit to see your consistency here." /> : null}
        {(report.data?.habits || []).map((h, i) => (
          <View key={h.id} style={{paddingVertical: 8}}>
            <View style={kitStyles.row}>
              <Text style={[kitStyles.rowTitle, {flex: 1}]}>{h.name}</Text>
              <Text style={kitStyles.rowSub}>
                {h.days_met}/{h.days} days · {num(h.total)} {h.unit}
              </Text>
            </View>
            <View style={styles.dayStrip}>
              {h.daily.map(d => (
                <View
                  key={d.date}
                  style={[
                    styles.dayCell,
                    {backgroundColor: d.amount > 0 ? ChartPalette[i % ChartPalette.length] : Colors.borderSubtle},
                  ]}
                />
              ))}
            </View>
          </View>
        ))}
      </Card>
      <Card>
        <SectionTitle title="New habit" hint="Reminders come to this PC and your phone at the set time." />
        <View style={kitStyles.row}>
          <Field grow value={name} onChangeText={setName} placeholder="Name (Reading, Workout…)" />
          <Field value={target} onChangeText={setTarget} placeholder="Target" keyboardType="decimal-pad" style={{width: 80}} />
          <Field value={unit} onChangeText={setUnit} placeholder="Unit" style={{width: 100}} />
          <Field value={time} onChangeText={setTime} placeholder="Reminder 07:30" style={{width: 130}} />
          <Btn label="Create" icon={<Plus size={14} color={Colors.textOnAccent} />} onPress={create} />
        </View>
        <ErrorNote text={err} />
      </Card>
    </View>
  );
};

// ------------------------------------------------------------------ tasks

const TasksTab: React.FC = () => {
  const qc = useQueryClient();
  const [status, setStatus] = useState<'pending' | 'overdue' | 'completed' | 'all'>('pending');
  const q = useQuery({queryKey: ['life', 'tasks', status], queryFn: () => lifeApi.tasks(status)});
  const [err, setErr] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editPriority, setEditPriority] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');

  const complete = async (id: string) => {
    try {
      await lifeApi.completeTask(id);
      qc.invalidateQueries({queryKey: ['life']});
      qc.invalidateQueries({queryKey: ['tasks']});
    } catch (e) {
      setErr(errText(e));
    }
  };
  const startEdit = (t: {id: string; title: string; priority: string}) => {
    if (editingId === t.id) {
      setEditingId(null);
      return;
    }
    setEditingId(t.id);
    setEditTitle(t.title);
    const pr = t.priority === 'low' || t.priority === 'high' || t.priority === 'critical' ? t.priority : 'medium';
    setEditPriority(pr);
  };
  const saveEdit = async (id: string) => {
    const clean = editTitle.trim();
    if (!clean) {
      setErr('Task title cannot be empty.');
      return;
    }
    try {
      setErr(null);
      await lifeApi.updateTask(id, {title: clean, priority: editPriority});
      setEditingId(null);
      qc.invalidateQueries({queryKey: ['life']});
      qc.invalidateQueries({queryKey: ['tasks']});
    } catch (e) {
      setErr(errText(e));
    }
  };
  const prColor = (p: string) => (p === 'urgent' || p === 'critical' ? Colors.red : p === 'high' ? Colors.amber : p === 'low' ? Colors.textMuted : Colors.cyan);
  const now = Date.now();
  return (
    <View style={styles.stack}>
      <View style={kitStyles.row}>
        {(['pending', 'overdue', 'completed', 'all'] as const).map(s => (
          <Chip key={s} label={s[0].toUpperCase() + s.slice(1)} active={status === s} onPress={() => setStatus(s)} />
        ))}
      </View>
      <Card>
        <SectionTitle title="Tasks" hint='Add by voice or the bar above: "remind me to submit my assignment tomorrow at 9 AM".' />
        {q.isLoading ? <ActivityIndicator color={Colors.cyan} /> : null}
        {q.data && q.data.tasks.length === 0 ? <Empty text={`No ${status === 'all' ? '' : status + ' '}tasks.`} /> : null}
        {(q.data?.tasks || []).map(t => {
          const due = t.due_date ? new Date(t.due_date).getTime() : 0;
          const overdue = t.status !== 'completed' && due && due < now;
          const isEditing = editingId === t.id;
          return (
            <View key={t.id} style={kitStyles.listRow}>
              <Pressable
                onPress={() => t.status !== 'completed' && complete(t.id)}
                disabled={t.status === 'completed'}
                accessibilityRole="checkbox"
                accessibilityState={{checked: t.status === 'completed'}}
                accessibilityLabel={`Complete ${t.title}`}
                hitSlop={8}>
                {t.status === 'completed' ? (
                  <CheckCircle2 size={20} color={Colors.lime} />
                ) : (
                  <Circle size={20} color={Colors.textMuted} />
                )}
              </Pressable>
              <View style={{flex: 1, minWidth: 0}}>
                {isEditing ? (
                  <View style={styles.stack}>
                    <Field value={editTitle} onChangeText={setEditTitle} placeholder="Task title" onSubmitEditing={() => saveEdit(t.id)} />
                    <View style={kitStyles.row}>
                      {(['low', 'medium', 'high', 'critical'] as const).map(p => (
                        <Chip key={p} label={p} active={editPriority === p} color={prColor(p)} onPress={() => setEditPriority(p)} />
                      ))}
                      <Btn label="Save" icon={<Check size={13} color={Colors.textOnAccent} />} onPress={() => saveEdit(t.id)} />
                    </View>
                  </View>
                ) : (
                  <>
                    <Text
                      style={[kitStyles.rowTitle, t.status === 'completed' && {textDecorationLine: 'line-through', color: Colors.textMuted}]}
                      numberOfLines={2}>
                      {t.title}
                    </Text>
                    <Text style={[kitStyles.rowSub, overdue ? {color: Colors.red} : null]}>
                      {t.due_date ? `${overdue ? 'Overdue · ' : 'Due '}${shortDateTime(t.due_date)}` : 'No due date'}
                    </Text>
                  </>
                )}
              </View>
              {!isEditing && <Chip label={t.priority} color={prColor(t.priority)} />}
              <IconBtn label="Edit task" onPress={() => startEdit(t)}>
                <Pencil size={15} color={isEditing ? Colors.teal : Colors.textMuted} />
              </IconBtn>
            </View>
          );
        })}
        <ErrorNote text={err} />
      </Card>
      <Card>
        <SectionTitle title="Upcoming reminders" />
        {(q.data?.reminders || []).length === 0 ? <Empty text="No reminders scheduled." /> : null}
        {(q.data?.reminders || []).map(r => (
          <View key={r.id} style={kitStyles.listRow}>
            <Bell size={16} color={Colors.cyan} />
            <View style={{flex: 1, minWidth: 0}}>
              <Text style={kitStyles.rowTitle} numberOfLines={2}>
                {r.message}
              </Text>
              <Text style={kitStyles.rowSub}>
                {shortDateTime(r.trigger_at)}
                {r.recurrence ? ` · repeats ${r.recurrence}` : ''}
              </Text>
            </View>
          </View>
        ))}
      </Card>
    </View>
  );
};

// ------------------------------------------------------------------ goals

const GoalCard: React.FC<{g: Goal}> = ({g}) => {
  const qc = useQueryClient();
  const [ms, setMs] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({queryKey: ['life']});
  const toggle = async (id: string, done: boolean) => {
    await lifeApi.setMilestone(id, done).catch(e => setErr(errText(e)));
    refresh();
  };
  const addMs = async () => {
    const titles = ms.split(/[,;\n]/).map(s => s.trim()).filter(Boolean);
    if (!titles.length) return;
    await lifeApi.addMilestones(g.id, titles).catch(e => setErr(errText(e)));
    setMs('');
    refresh();
  };
  const remove = async () => {
    if (!(await confirmAction('Delete goal?', `"${g.title}" and its milestones will be removed.`))) return;
    await lifeApi.deleteGoal(g.id).catch(e => setErr(errText(e)));
    refresh();
  };
  const done = g.status === 'done' || g.percent >= 100;
  const progressText =
    g.kind === 'savings'
      ? `${fmtMoney(g.current)} of ${fmtMoney(g.target)}`
      : g.kind === 'milestones'
      ? `${g.milestones.filter(m => m.done).length} of ${g.milestones.length} milestones`
      : `${num(g.current)} of ${g.target ?? 0} ${g.unit || ''}${g.kind === 'habit_daily' ? ' today' : ''}`;
  return (
    <Card accent={done ? Colors.lime : Colors.teal}>
      <View style={kitStyles.row}>
        <View style={{flex: 1, minWidth: 0}}>
          <Text style={kitStyles.rowTitle}>{g.title}</Text>
          <Text style={kitStyles.rowSub}>
            {progressText}
            {g.deadline ? ` · by ${new Date(g.deadline).toLocaleDateString([], {day: 'numeric', month: 'short'})}` : ''}
          </Text>
        </View>
        <Text style={[styles.goalPct, {color: done ? Colors.lime : Colors.cyan}]}>{Math.round(g.percent)}%</Text>
        <IconBtn label={`Delete ${g.title}`} onPress={remove}>
          <Trash2 size={13} color={Colors.textMuted} />
        </IconBtn>
      </View>
      <View style={{marginVertical: 10}}>
        <ProgressBar percent={g.percent} color={done ? Colors.lime : Colors.teal} height={7} />
      </View>
      {g.milestones.map(m => (
        <Pressable
          key={m.id}
          onPress={() => toggle(m.id, !m.done)}
          style={styles.msRow}
          accessibilityRole="checkbox"
          accessibilityState={{checked: m.done}}>
          {m.done ? <Check size={15} color={Colors.lime} /> : <Circle size={15} color={Colors.textMuted} />}
          <Text style={[styles.msText, m.done && {color: Colors.textMuted, textDecorationLine: 'line-through'}]}>{m.title}</Text>
        </Pressable>
      ))}
      {g.kind === 'milestones' ? (
        <View style={[kitStyles.row, {marginTop: 8}]}>
          <Field grow value={ms} onChangeText={setMs} placeholder="Add milestones, separated by commas" onSubmitEditing={addMs} />
          <Btn small kind="soft" label="Add" onPress={addMs} />
        </View>
      ) : null}
      <ErrorNote text={err} />
    </Card>
  );
};

const GoalsTab: React.FC<{wide: boolean}> = ({wide}) => {
  const qc = useQueryClient();
  const goals = useQuery({queryKey: ['life', 'goals'], queryFn: lifeApi.goals});
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<Goal['kind']>('milestones');
  const [target, setTarget] = useState('');
  const [unit, setUnit] = useState('hours');
  const [habit, setHabit] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const create = async () => {
    if (!title.trim()) return setErr('Give the goal a title.');
    const t = parseFloat(target.replace(/[,₹\s]/g, ''));
    if (kind !== 'milestones' && (!t || t <= 0)) return setErr('Set a target above zero.');
    if ((kind === 'habit_daily' || kind === 'habit_total') && !habit.trim()) return setErr('Which habit counts towards it?');
    try {
      await lifeApi.createGoal({
        title: title.trim(),
        kind,
        target: kind === 'milestones' ? undefined : t,
        unit: kind === 'savings' ? '₹' : kind === 'milestones' ? undefined : unit,
        habit: habit.trim() || undefined,
      });
      setTitle('');
      setTarget('');
      setHabit('');
      setErr(null);
      qc.invalidateQueries({queryKey: ['life']});
    } catch (e) {
      setErr(errText(e));
    }
  };
  return (
    <View style={styles.stack}>
      {goals.data && goals.data.length === 0 ? (
        <Card>
          <Empty text='No goals yet. Try "my goal is to save ₹10,000 by March" or "goal: study 3 hours daily".' />
        </Card>
      ) : null}
      <View style={[styles.grid, styles.gridWide]}>
        {(goals.data || []).map(g => (
          <View key={g.id} style={wide ? styles.half : styles.full}>
            <GoalCard g={g} />
          </View>
        ))}
      </View>
      <Card>
        <SectionTitle title="New goal" hint="Progress updates itself from your money and habit logs." />
        <View style={[kitStyles.row, {marginBottom: 8}]}>
          {(
            [
              ['milestones', 'Milestones'],
              ['savings', 'Save money'],
              ['habit_daily', 'Daily habit'],
              ['habit_total', 'Habit total'],
            ] as const
          ).map(([k, l]) => (
            <Chip key={k} label={l} active={kind === k} onPress={() => setKind(k)} />
          ))}
        </View>
        <View style={kitStyles.row}>
          <Field grow value={title} onChangeText={setTitle} placeholder="Goal (Learn React, Emergency fund…)" />
          {kind !== 'milestones' ? (
            <Field value={target} onChangeText={setTarget} placeholder={kind === 'savings' ? '₹ target' : 'Target'} keyboardType="decimal-pad" style={{width: 110}} />
          ) : null}
          {kind === 'habit_daily' || kind === 'habit_total' ? (
            <>
              <Field value={habit} onChangeText={setHabit} placeholder="Habit (Study)" style={{width: 130}} />
              <Field value={unit} onChangeText={setUnit} placeholder="Unit" style={{width: 90}} />
            </>
          ) : null}
          <Btn label="Create" icon={<Plus size={14} color={Colors.textOnAccent} />} onPress={create} />
        </View>
        <ErrorNote text={err} />
      </Card>
    </View>
  );
};

// ------------------------------------------------------------------ journal

const JournalTab: React.FC = () => {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const entries = useQuery({queryKey: ['life', 'journal', query], queryFn: () => lifeApi.journal(query || undefined)});
  const [text, setText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const add = async () => {
    if (!text.trim()) return;
    try {
      await lifeApi.addJournal(text.trim());
      setText('');
      setErr(null);
      qc.invalidateQueries({queryKey: ['life']});
    } catch (e) {
      setErr(errText(e));
    }
  };
  const remove = async (id: string) => {
    if (!(await confirmAction('Delete entry?', 'This journal entry will be removed.'))) return;
    await lifeApi.deleteJournal(id).catch(e => setErr(errText(e)));
    qc.invalidateQueries({queryKey: ['life']});
  };
  return (
    <View style={styles.stack}>
      <Card accent={Colors.teal}>
        <SectionTitle title="Write a note" hint="Sorted by date, topic and mood for you. Ask later: “what did I write about the project?”" />
        <Field value={text} onChangeText={setText} placeholder="How did today go?" multiline />
        <View style={[kitStyles.row, {marginTop: 8, justifyContent: 'flex-end'}]}>
          <Btn label="Save entry" onPress={add} />
        </View>
        <ErrorNote text={err} />
      </Card>
      <Card>
        <SectionTitle
          title={query ? `Results for “${query}”` : 'Recent entries'}
          right={
            <View style={[kitStyles.row, {flexWrap: 'nowrap'}]}>
              <Field value={search} onChangeText={setSearch} placeholder="Search" style={{width: 150}} onSubmitEditing={() => setQuery(search.trim())} />
              {query ? <Btn small kind="ghost" label="Clear" onPress={() => { setSearch(''); setQuery(''); }} /> : null}
            </View>
          }
        />
        {entries.data && entries.data.length === 0 ? <Empty text={query ? 'Nothing matches.' : 'No entries yet.'} /> : null}
        {(entries.data || []).map(e => (
          <View key={e.id} style={kitStyles.listRow}>
            <View style={{flex: 1, minWidth: 0}}>
              <Text style={styles.journalText} selectable>
                {e.text}
              </Text>
              <View style={[kitStyles.row, {marginTop: 6}]}>
                <Chip label={e.category} />
                {e.mood ? <Chip label={e.mood} color={Colors.sky} /> : null}
                <Text style={kitStyles.rowSub}>{shortDateTime(e.entry_date)}</Text>
              </View>
            </View>
            <IconBtn label="Delete entry" onPress={() => remove(e.id)}>
              <Trash2 size={13} color={Colors.textMuted} />
            </IconBtn>
          </View>
        ))}
      </Card>
    </View>
  );
};

// ------------------------------------------------------------------ inbox

const InboxTab: React.FC = () => {
  const qc = useQueryClient();
  const q = useQuery({queryKey: ['life', 'notifications'], queryFn: () => lifeApi.notifications(100)});
  const [open, setOpen] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({queryKey: ['life']});
  const readAll = async () => {
    await lifeApi.markRead().catch(() => {});
    refresh();
  };
  const remove = async (n: LifeNotification) => {
    await lifeApi.deleteNotification(n.id).catch(() => {});
    refresh();
  };
  const levelColor = (l: string) => (l === 'alert' ? Colors.red : l === 'warn' ? Colors.amber : Colors.teal);
  return (
    <Card>
      <SectionTitle
        title="Notifications"
        hint="Reminders, budget warnings, sentry alerts and screen text from your PC."
        right={<Btn small kind="ghost" label="Mark all read" onPress={readAll} />}
      />
      {q.data && q.data.length === 0 ? <Empty text="You're all caught up." /> : null}
      {(q.data || []).map(n => {
        const expanded = open === n.id;
        const fullText = n.payload?.text as string | undefined;
        return (
          <View key={n.id} style={[kitStyles.listRow, {alignItems: 'flex-start'}]}>
            <View style={[styles.levelDot, {backgroundColor: levelColor(n.level), opacity: n.read ? 0.35 : 1}]} />
            <Pressable
              style={{flex: 1, minWidth: 0}}
              onPress={() => {
                setOpen(expanded ? null : n.id);
                if (!n.read) lifeApi.markRead([n.id]).then(refresh).catch(() => {});
              }}>
              <Text style={[kitStyles.rowTitle, n.read && {color: Colors.textSecondary}]}>{n.title}</Text>
              {n.body ? (
                <Text style={styles.notifBody} numberOfLines={expanded ? undefined : 2}>
                  {n.body}
                </Text>
              ) : null}
              {expanded && fullText ? (
                <ScrollView style={styles.ocrBox} nestedScrollEnabled>
                  <Text selectable style={kitStyles.mono}>
                    {fullText}
                  </Text>
                </ScrollView>
              ) : null}
              <Text style={kitStyles.rowSub}>
                {n.kind} · {timeAgo(n.created_at)}
                {fullText && !expanded ? ' · tap to read the full text' : ''}
              </Text>
            </Pressable>
            <IconBtn label="Delete notification" onPress={() => remove(n)}>
              <Trash2 size={13} color={Colors.textMuted} />
            </IconBtn>
          </View>
        );
      })}
    </Card>
  );
};

// ------------------------------------------------------------------ screen

const PLACEHOLDERS: Record<LifeTab, string> = {
  money: 'Spent ₹180 on coffee · Received ₹5,000 salary · How much this week?',
  habits: 'Studied for 2 hours · Read 20 pages · Completed my workout',
  tasks: 'Remind me to submit my assignment tomorrow at 9 AM',
  goals: 'My goal is to save ₹10,000 by March',
  journal: 'Note: the demo went really well today',
  inbox: 'Summary of today',
};

export const LifeScreen: React.FC<{initialTab?: LifeTab}> = ({initialTab = 'money'}) => {
  const {width, isMobile} = useResponsiveLayout();
  const wide = width >= 900;
  const [tab, setTab] = useState<LifeTab>(initialTab);
  const qc = useQueryClient();
  const [refreshing, setRefreshing] = useState(false);
  const unread = useQuery({
    queryKey: ['life', 'notifications', 'unread'],
    queryFn: () => lifeApi.notifications(100).then(list => list.filter(n => !n.read).length),
    refetchInterval: 30000,
  });
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await qc.invalidateQueries({queryKey: ['life']});
    setRefreshing(false);
  }, [qc]);

  const body = useMemo(() => {
    switch (tab) {
      case 'money':
        return <MoneyTab wide={wide} />;
      case 'habits':
        return <HabitsTab wide={wide} />;
      case 'tasks':
        return <TasksTab />;
      case 'goals':
        return <GoalsTab wide={wide} />;
      case 'journal':
        return <JournalTab />;
      case 'inbox':
        return <InboxTab />;
    }
  }, [tab, wide]);

  return (
    <View style={styles.root}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.tabBar}
        contentContainerStyle={styles.tabBarContent}>
        {TABS.map(t => {
          const Icon = t.icon;
          const active = t.key === tab;
          return (
            <Pressable
              key={t.key}
              onPress={() => setTab(t.key)}
              style={[styles.tab, active && styles.tabActive]}
              accessibilityRole="tab"
              accessibilityState={{selected: active}}>
              <Icon size={15} color={active ? Colors.cyan : Colors.textMuted} />
              <Text style={[styles.tabText, active && styles.tabTextActive]}>{t.label}</Text>
              {t.key === 'inbox' && (unread.data || 0) > 0 ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{unread.data}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </ScrollView>
      <ScrollView
        style={{flex: 1}}
        contentContainerStyle={[styles.content, isMobile && {padding: 12, paddingBottom: 96}]}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.cyan} />}>
        <TellEdith placeholder={PLACEHOLDERS[tab]} />
        {body}
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: Colors.bgBase},
  tabBar: {flexGrow: 0, borderBottomWidth: 1, borderBottomColor: Colors.borderSubtle, backgroundColor: Colors.bgElevated},
  tabBarContent: {paddingHorizontal: 12, gap: 4, alignItems: 'center'},
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  tabActive: {borderBottomColor: Colors.teal},
  tabText: {fontSize: 13, fontWeight: '600', color: Colors.textMuted},
  tabTextActive: {color: Colors.textPrimary},
  badge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: Colors.sky,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 5,
  },
  badgeText: {fontSize: 10.5, fontWeight: '800', color: Colors.textOnAccent},
  content: {padding: 18, gap: 14, maxWidth: Layout.maxContentWidth, width: '100%', alignSelf: 'center', paddingBottom: 40},
  stack: {gap: 14},
  grid: {gap: 14},
  gridWide: {flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start'},
  half: {flexGrow: 1, flexBasis: 380, minWidth: 0},
  third: {flexGrow: 1, flexBasis: 260, maxWidth: '100%', minWidth: 0},
  full: {width: '100%'},
  tellCard: {paddingTop: 16},
  tellRow: {flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap'},
  tellReply: {marginTop: 10, fontSize: 13, color: Colors.textSecondary, lineHeight: 19},
  note: {marginTop: 8, fontSize: 12, color: Colors.cyan},
  txAmount: {fontSize: 14, fontWeight: '700', marginRight: 4},
  miniLabel: {fontSize: 10, fontWeight: '700', letterSpacing: 0.8, color: Colors.textMuted},
  bars: {flexDirection: 'row', alignItems: 'flex-end', gap: 6, height: 130, marginTop: 8},
  barCol: {flex: 1, alignItems: 'center', justifyContent: 'flex-end', gap: 4},
  bar: {width: '70%', maxWidth: 30, borderRadius: 6, backgroundColor: Colors.teal},
  barValue: {fontSize: 9.5, color: Colors.textMuted},
  barLabel: {fontSize: 10, color: Colors.textMuted},
  dot: {width: 8, height: 8, borderRadius: 4},
  habitCard: {gap: 0},
  habitStatus: {fontSize: 12, fontWeight: '700'},
  streak: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: Radii.full,
    backgroundColor: Colors.amberDim,
  },
  streakText: {fontSize: 12, fontWeight: '800', color: Colors.amber},
  dayStrip: {flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 6},
  dayCell: {width: 16, height: 16, borderRadius: 4},
  goalPct: {fontSize: 18, fontWeight: '700', letterSpacing: -0.4},
  msRow: {flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 5},
  msText: {fontSize: 13, color: Colors.textPrimary, flex: 1},
  journalText: {fontSize: 13.5, color: Colors.textPrimary, lineHeight: 20},
  levelDot: {width: 8, height: 8, borderRadius: 4, marginTop: 6},
  notifBody: {fontSize: 12.5, color: Colors.textSecondary, marginTop: 3, lineHeight: 18},
  ocrBox: {
    maxHeight: 260,
    marginTop: 8,
    padding: 10,
    borderRadius: Radii.md,
    backgroundColor: Colors.bgInput,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
});


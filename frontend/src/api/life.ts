/**
 * API for the personal life system (money, habits, tasks, journal, goals, notifications),
 * desktop tools (screen OCR, sentry, focus, clipboard, search, files, PC health),
 * one-tap modes, feature settings and wake words.
 */
import {getApiBase, getAuthToken} from './config';
import {ApiError} from './client';

async function call<T>(path: string, init: RequestInit = {}, timeoutMs = 20000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  const token = getAuthToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const res = await fetch(`${getApiBase()}/api/v1${path}`, {
      ...init,
      headers,
      signal: controller.signal,
    });
    if (!res.ok) {
      let detail = res.statusText || `HTTP ${res.status}`;
      try {
        const body = await res.json();
        if (body?.detail) detail = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail);
      } catch {}
      throw new ApiError(detail, res.status);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

const post = <T>(path: string, body?: any, timeoutMs?: number) =>
  call<T>(path, {method: 'POST', body: body === undefined ? undefined : JSON.stringify(body)}, timeoutMs);
const patch = <T>(path: string, body: any) => call<T>(path, {method: 'PATCH', body: JSON.stringify(body)});
const put = <T>(path: string, body: any) => call<T>(path, {method: 'PUT', body: JSON.stringify(body)});
const del = <T>(path: string) => call<T>(path, {method: 'DELETE'});

// ------------------------------------------------------------------ types

export interface MoneyTotals {
  period: string;
  label: string;
  expense: number;
  income: number;
  transfer: number;
  net: number;
  count: number;
  by_category: {category: string; amount: number}[];
}

export interface TrendPoint {
  date: string;
  label: string;
  expense: number;
  income: number;
}

export interface BudgetStatus {
  category: string;
  limit: number;
  spent: number;
  remaining: number;
  percent: number;
}

export interface Transaction {
  id: string;
  kind: 'expense' | 'income' | 'transfer';
  amount: number;
  category: string;
  description: string | null;
  method: string | null;
  counterparty?: string | null;
  occurred_at: string;
  source?: string;
  recurring_id?: string | null;
}

export interface HabitToday {
  id: string;
  name: string;
  unit: string;
  daily_target: number;
  reminder_time: string | null;
  keywords: string | null;
  active: boolean;
  productive: boolean;
  today: number;
  percent: number;
  status: 'completed' | 'pending' | 'missed' | string;
  missed_yesterday?: boolean;
  streak: number;
}

export interface HabitWeek {
  period: string;
  label: string;
  overall: number;
  habits: {
    id: string;
    name: string;
    unit: string;
    days_met: number;
    days: number;
    consistency: number;
    total: number;
    daily: {date: string; amount: number}[];
  }[];
}

export interface LifeTask {
  id: string;
  title: string;
  status: string;
  priority: string;
  due_date: string | null;
  completed_at: string | null;
  created_at: string;
}

export interface Reminder {
  id: string;
  message: string;
  trigger_at: string;
  recurrence: string | null;
  task_id: string | null;
}

export interface Milestone {
  id: string;
  title: string;
  done: boolean;
  position?: number;
}

export interface Goal {
  id: string;
  title: string;
  kind: 'savings' | 'habit_daily' | 'habit_total' | 'milestones';
  target: number | null;
  unit: string | null;
  status: string;
  deadline: string | null;
  start_date?: string;
  current: number;
  percent: number;
  milestones: Milestone[];
}

export interface TimelineItem {
  at: string;
  type: string;
  kind: string;
  title: string;
  id: string;
}

export interface JournalEntry {
  id: string;
  text: string;
  category: string;
  topics: string | null;
  mood: string | null;
  entry_date: string;
}

export interface LifeNotification {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  payload: any;
  level: 'info' | 'warn' | 'alert' | string;
  read: boolean;
  created_at: string;
}

export interface LifeDashboard {
  generated_at: string;
  money: {
    today: MoneyTotals;
    week: MoneyTotals;
    month: MoneyTotals;
    trend_7: TrendPoint[];
    trend_30: TrendPoint[];
    budgets: BudgetStatus[];
    balance_month: number;
  };
  habits: {today: HabitToday[]; week: HabitWeek};
  productivity: {
    today: {total: number; habit_hours: number; focus_hours: number; by_habit: Record<string, number>};
    week: {total: number; habit_hours: number; focus_hours: number; by_habit: Record<string, number>};
  };
  tasks: {pending: LifeTask[]; overdue: LifeTask[]; reminders: Reminder[]};
  goals: Goal[];
  timeline: TimelineItem[];
  notifications_unread: number;
  app_usage: {app: string; minutes: number; category: string}[];
}

export interface CommandReply {
  handled: boolean;
  reply: string;
  speech?: string;
  kind?: string;
  data?: any;
}

export interface FeatureSetting {
  enabled: boolean;
  label: string;
  [key: string]: any;
}

export interface ModeStep {
  action: string;
  [key: string]: any;
}

export interface OneTapMode {
  id: string;
  name: string;
  icon?: string;
  description?: string;
  trigger_phrases: string[];
  steps: ModeStep[];
  last_run: {at: string; status: string} | null;
}

export interface ModeRunResult {
  status: string;
  message: string;
  dry_run?: boolean;
  results: {action: string; status: string; summary: string}[];
}

export interface OcrResult {
  status: string;
  message?: string;
  text?: string;
  kind?: 'error' | 'code' | 'text';
  errors?: string[];
  line_count?: number;
  chars?: number;
  image?: string;
  captured_at?: string;
  sent_to_phone?: boolean;
}

export interface SentryStatus {
  running: boolean;
  started_at: string | null;
  alerts: number;
  last_alert: string | null;
  last_error: string | null;
  frames: number;
  last_score: number;
  settings: Record<string, any>;
}

export interface FocusState {
  current: {
    id: string;
    label: string;
    planned_minutes: number;
    started_at: string;
    ends_at: string;
    status: string;
    remaining_seconds: number;
    distractions: number;
  } | null;
  stats_7d: {sessions: number; completed: number; minutes: number; distractions: number};
}

export interface ClipItem {
  id: string;
  content: string;
  kind: 'text' | 'code' | 'link';
  origin: 'pc' | 'phone';
  pinned: boolean;
  summary: string | null;
  created_at: string;
}

export interface PcHealth {
  cpu_percent: number;
  cpu_count: number;
  cpu_freq_mhz: number | null;
  ram: {used_gb: number; total_gb: number; percent: number};
  disks: {mount: string; total_gb: number; free_gb: number; percent: number}[];
  gpu: {name: string; util_percent: number; mem_used_mb: number; mem_total_mb: number; temp_c: number | null} | null;
  temperatures: Record<string, number>;
  battery: {percent: number; plugged: boolean} | null;
  uptime_hours: number;
  top_memory: {name: string; mb: number}[];
  warnings: string[];
}

export interface SearchResults {
  query: string;
  total: number;
  results: Record<string, any[]>;
}

export interface WakeWords {
  enabled: boolean;
  phrases: string[];
  sensitivity: number;
  allow_name_only: boolean;
}

// ------------------------------------------------------------------ calls

export const lifeApi = {
  // overview
  dashboard: () => call<LifeDashboard>('/life/dashboard'),
  command: (text: string) => post<CommandReply>('/life/command', {text, context: 'app'}),
  summary: (period: 'today' | 'week' | 'month' = 'today') =>
    call<{text: string; speech?: string; [k: string]: any}>(`/life/summary?period=${period}`),

  // money
  transactions: (period = 'month', kind?: string, limit = 60) =>
    call<Transaction[]>(`/life/transactions?period=${period}${kind ? `&kind=${kind}` : ''}&limit=${limit}`),
  addTransaction: (tx: Partial<Transaction>) =>
    post<{transaction: Transaction; warnings: string[]}>('/life/transactions', tx),
  updateTransaction: (id: string, changes: Partial<Transaction>) => patch<Transaction>(`/life/transactions/${id}`, changes),
  deleteTransaction: (id: string) => del<{status: string}>(`/life/transactions/${id}`),
  budgets: () => call<BudgetStatus[]>('/life/budgets'),
  setBudget: (category: string, monthly_limit: number) => post('/life/budgets', {category, monthly_limit}),
  deleteBudget: (category: string) => del(`/life/budgets/${encodeURIComponent(category)}`),
  recurring: () => call<any[]>('/life/recurring'),
  setRecurring: (id: string, active: boolean) => post(`/life/recurring/${id}/${active ? 'resume' : 'pause'}`),

  // habits
  habits: () => call<HabitToday[]>('/life/habits'),
  createHabit: (h: {name: string; unit: string; daily_target: number; reminder_time?: string | null}) =>
    post<HabitToday>('/life/habits', h),
  updateHabit: (id: string, changes: Partial<HabitToday>) => patch(`/life/habits/${id}`, changes),
  deleteHabit: (id: string) => del(`/life/habits/${id}`),
  logHabit: (id: string, amount: number) => post(`/life/habits/${id}/log`, {amount}),
  habitReport: (period: 'week' | 'month' = 'week') => call<HabitWeek>(`/life/habits/report?period=${period}`),

  // tasks
  tasks: (status: 'pending' | 'completed' | 'overdue' | 'all' = 'pending') =>
    call<{tasks: LifeTask[]; reminders: Reminder[]}>(`/life/tasks?status=${status}`),
  completeTask: (id: string) => post(`/life/tasks/${id}/complete`),
  updateTask: (id: string, body: {title?: string; priority?: string; status?: string; due_date?: string}) =>
    call<LifeTask>(`/life/tasks/${id}`, {method: 'PATCH', body: JSON.stringify(body)}),

  // journal
  journal: (q?: string) => call<JournalEntry[]>(q ? `/life/journal?q=${encodeURIComponent(q)}` : '/life/journal'),
  addJournal: (text: string) => post<JournalEntry>('/life/journal', {text}),
  deleteJournal: (id: string) => del(`/life/journal/${id}`),

  // goals
  goals: () => call<Goal[]>('/life/goals'),
  createGoal: (g: {title: string; kind: Goal['kind']; target?: number; unit?: string; habit?: string; deadline?: string; milestones?: string[]}) =>
    post<Goal>('/life/goals', g),
  updateGoal: (id: string, changes: Partial<Goal>) => patch(`/life/goals/${id}`, changes),
  deleteGoal: (id: string) => del(`/life/goals/${id}`),
  addMilestones: (id: string, titles: string[]) => post(`/life/goals/${id}/milestones`, {titles}),
  setMilestone: (id: string, done: boolean) => post<Goal>(`/life/milestones/${id}/${done ? 'done' : 'undo'}`),

  // memories
  memories: () => call<{id: string; text: string; category: string; created_at: string}[]>('/life/memories'),
  remember: (text: string) => post('/life/memories', {text}),
  forget: (id: string) => del(`/life/memories/${id}`),

  // notifications
  notifications: (limit = 50) => call<LifeNotification[]>(`/life/notifications?limit=${limit}`),
  markRead: (ids?: string[]) => post('/life/notifications/read', {ids: ids || null}),
  deleteNotification: (id: string) => del(`/life/notifications/${id}`),

  // settings
  features: () => call<Record<string, FeatureSetting>>('/life/features'),
  setFeature: (key: string, changes: Record<string, any>) =>
    patch<FeatureSetting>(`/life/features/${key}`, {changes}),
  backup: () => post<{status: string; file: string}>('/life/backup', undefined, 60000),
  backups: () => call<{name: string; size_kb: number; created: string}[]>('/life/backups'),
};

export const desktopApi = {
  ocr: (target: 'screen' | 'window' = 'screen', send_to_phone?: boolean) =>
    post<OcrResult>('/desktop/ocr', {target, send_to_phone}, 45000),
  sentry: () => call<SentryStatus>('/desktop/sentry'),
  sentryAction: (action: 'start' | 'stop') =>
    post<{status: string; message?: string}>(`/desktop/sentry/${action}`, undefined, 20000),
  focus: () => call<FocusState>('/desktop/focus'),
  startFocus: (minutes: number, label: string) => post('/desktop/focus/start', {minutes, label}),
  stopFocus: () => post('/desktop/focus/stop'),
  usage: () => call<any>('/desktop/usage'),
  clipboard: () => call<{enabled: boolean; items: ClipItem[]}>('/desktop/clipboard'),
  sendClip: (content: string) => post<{status: string; item: ClipItem}>('/desktop/clipboard', {content, copy_to_pc: true}),
  pinClip: (id: string, pinned: boolean) => patch<ClipItem>(`/desktop/clipboard/${id}`, {pinned}),
  deleteClip: (id: string) => del(`/desktop/clipboard/${id}`),
  summarizeClip: (id: string) => post<ClipItem>(`/desktop/clipboard/${id}/summarize`, undefined, 90000),
  search: (q: string) => call<SearchResults>(`/desktop/search?q=${encodeURIComponent(q)}`, {}, 20000),
  askFile: (path: string, question?: string) =>
    post<{name: string; type: string; pages?: number; answer: string; preview?: string}>(
      '/desktop/files/ask',
      {path, question: question || null},
      120000,
    ),
  health: () => call<PcHealth>('/desktop/health', {}, 20000),
};

export const modesApi = {
  list: () => call<{modes: OneTapMode[]; actions: Record<string, string>}>('/automation/modes'),
  raw: () => call<{yaml: string}>('/automation/modes/raw'),
  saveRaw: (yaml: string) => put<{modes: OneTapMode[]}>('/automation/modes/raw', {yaml}),
  upsert: (mode: Partial<OneTapMode>) => post<OneTapMode>('/automation/modes', mode),
  remove: (id: string) => del(`/automation/modes/${id}`),
  run: (id: string, dryRun = false) =>
    post<ModeRunResult>(`/automation/modes/${id}/run${dryRun ? '?dry_run=true' : ''}`, undefined, 120000),
};

// ------------------------------------------------------------------ smart triggers

export type TriggerConditionType =
  | 'battery_below'
  | 'battery_above'
  | 'disk_free_below'
  | 'ram_usage_above';
export type TriggerActionType = 'notify' | 'run_routine' | 'run_mode' | 'command';

export interface TriggerCondition {
  type: TriggerConditionType;
  percent: number;
  only_unplugged?: boolean;
}

export interface TriggerAction {
  type: TriggerActionType;
  title?: string;
  body?: string;
  name?: string;
  id?: string;
  text?: string;
}

export interface TriggerItem {
  id: string;
  name: string;
  description: string;
  condition: TriggerCondition;
  action: TriggerAction;
  cooldown_seconds: number;
  enabled: boolean;
  created_at: string;
  last_fired: string | null;
  last_result: string | null;
  fire_count: number;
}

export interface TriggerMetrics {
  battery_percent: number | null;
  battery_plugged: boolean | null;
  disk_free_percent: number | null;
  ram_used_percent: number | null;
}

export interface TriggerTestResult {
  status: string;
  message?: string;
  trigger?: string;
  condition_now?: string;
  condition_met?: boolean;
}

export const triggersApi = {
  list: () => call<{triggers: TriggerItem[]}>('/automation/triggers'),
  metrics: () => call<TriggerMetrics>('/automation/triggers/metrics', {}, 8000),
  create: (t: {
    name: string;
    description?: string;
    condition: TriggerCondition;
    action: TriggerAction;
    cooldown_seconds?: number;
    enabled?: boolean;
  }) => post<TriggerItem>('/automation/triggers', t),
  update: (id: string, changes: Record<string, any>) =>
    patch<TriggerItem>(`/automation/triggers/${id}`, changes),
  remove: (id: string) => del<{status: string}>(`/automation/triggers/${id}`),
  test: (id: string) => post<TriggerTestResult>(`/automation/triggers/${id}/test`, undefined, 30000),
};

export const wakeApi = {
  get: () => call<WakeWords>('/voice/wake-words'),
  save: (changes: Partial<WakeWords>) => put<WakeWords>('/voice/wake-words', changes),
};

/** ₹12,34,567 style (Indian digit grouping), no decimals for whole numbers. */
export function fmtMoney(n: number | null | undefined, symbol = '₹'): string {
  const v = Number(n || 0);
  const neg = v < 0;
  const abs = Math.abs(v);
  const whole = Math.floor(abs);
  const frac = Math.round((abs - whole) * 100);
  const s = String(whole);
  const last3 = s.slice(-3);
  const rest = s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  const grouped = rest ? `${rest},${last3}` : last3;
  return `${neg ? '-' : ''}${symbol}${grouped}${frac ? '.' + String(frac).padStart(2, '0') : ''}`;
}

export function timeAgo(iso: string): string {
  const t = new Date(iso).getTime();
  if (!t) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function shortDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const today = new Date();
  const tomorrow = new Date(today.getTime() + 86400000);
  const time = d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
  if (d.toDateString() === today.toDateString()) return `Today ${time}`;
  if (d.toDateString() === tomorrow.toDateString()) return `Tomorrow ${time}`;
  return `${d.toLocaleDateString([], {day: 'numeric', month: 'short'})} ${time}`;
}

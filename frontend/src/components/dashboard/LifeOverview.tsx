/**
 * Dashboard "today at a glance": money, habits, productive hours, tasks, goals and the
 * activity timeline. Every number comes from /api/v1/life/dashboard; empty data shows
 * a friendly hint instead of placeholders.
 */
import React, {useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {useQuery} from '@tanstack/react-query';
import {
  Activity,
  Bell,
  Clock3,
  Flame,
  ListTodo,
  Target,
  TrendingDown,
  Wallet,
} from 'lucide-react-native';
import {ChartPalette, Colors, Radii} from '../../theme/tokens';
import {LifeDashboard, fmtMoney, lifeApi, shortDateTime} from '../../api/life';
import {Card, Chip, Empty, ProgressBar, SectionTitle, kitStyles} from '../ui/Kit';
import {PcHealthCard} from '../ui/PcHealthCard';

type Go = (tab: 'money' | 'habits' | 'tasks' | 'goals' | 'journal' | 'inbox') => void;

const Tile: React.FC<{
  icon: any;
  color: string;
  label: string;
  value: string;
  sub: string;
  onPress: () => void;
}> = ({icon: Icon, color, label, value, sub, onPress}) => (
  <Pressable
    onPress={onPress}
    accessibilityRole="button"
    accessibilityLabel={`${label}: ${value}. ${sub}`}
    style={({pressed}) => [styles.tile, pressed && {opacity: 0.85, transform: [{scale: 0.99}]}]}>
    <View style={[styles.tileIcon, {backgroundColor: color + '22'}]}>
      <Icon size={16} color={color} />
    </View>
    <Text style={styles.tileLabel}>{label}</Text>
    <Text style={styles.tileValue} numberOfLines={1} adjustsFontSizeToFit>
      {value}
    </Text>
    <Text style={styles.tileSub} numberOfLines={1}>
      {sub}
    </Text>
  </Pressable>
);

const SpendChart: React.FC<{d: LifeDashboard}> = ({d}) => {
  const [range, setRange] = useState<7 | 30>(7);
  const pts = range === 7 ? d.money.trend_7 : d.money.trend_30;
  const max = Math.max(1, ...pts.map(p => Math.max(p.expense, p.income)));
  const total = pts.reduce((a, p) => a + p.expense, 0);
  return (
    <Card style={styles.wide} accent={Colors.teal}>
      <SectionTitle
        title="Spending trend"
        hint={`${fmtMoney(total)} spent in the last ${range} days · month balance ${fmtMoney(d.money.balance_month)}`}
        right={
          <View style={kitStyles.row}>
            <Chip label="7 days" active={range === 7} onPress={() => setRange(7)} />
            <Chip label="30 days" active={range === 30} onPress={() => setRange(30)} />
          </View>
        }
      />
      <View style={styles.chart}>
        {pts.map((p, i) => (
          <View key={p.date} style={styles.chartCol}>
            <View style={styles.chartBars}>
              <View
                style={[
                  styles.chartBar,
                  {height: `${Math.max(p.expense ? 4 : 1.5, (100 * p.expense) / max)}%`, backgroundColor: p.expense ? Colors.teal : Colors.borderSubtle},
                ]}
              />
              {p.income ? (
                <View style={[styles.chartBar, {height: `${Math.max(4, (100 * p.income) / max)}%`, backgroundColor: Colors.lime}]} />
              ) : null}
            </View>
            {range === 7 || i % 5 === 0 ? <Text style={styles.chartLabel}>{p.label}</Text> : <Text style={styles.chartLabel}> </Text>}
          </View>
        ))}
      </View>
      <View style={[kitStyles.row, {marginTop: 8}]}>
        <View style={[styles.legendDot, {backgroundColor: Colors.teal}]} />
        <Text style={kitStyles.rowSub}>Spent</Text>
        <View style={[styles.legendDot, {backgroundColor: Colors.lime, marginLeft: 8}]} />
        <Text style={kitStyles.rowSub}>Received</Text>
      </View>
      {d.money.budgets.length ? (
        <View style={{marginTop: 12, gap: 8}}>
          {d.money.budgets.slice(0, 3).map(b => (
            <View key={b.category}>
              <View style={kitStyles.row}>
                <Text style={[kitStyles.rowSub, {flex: 1}]}>{b.category === 'total' ? 'Monthly budget' : `${b.category} budget`}</Text>
                <Text style={kitStyles.rowSub}>
                  {b.remaining >= 0 ? `${fmtMoney(b.remaining)} left` : `${fmtMoney(-b.remaining)} over`}
                </Text>
              </View>
              <ProgressBar percent={b.percent} color={b.percent >= 100 ? Colors.red : b.percent >= 80 ? Colors.amber : Colors.teal} height={5} />
            </View>
          ))}
        </View>
      ) : null}
    </Card>
  );
};

export const LifeOverview: React.FC<{go: Go}> = ({go}) => {
  const q = useQuery({queryKey: ['life', 'dashboard'], queryFn: lifeApi.dashboard, refetchInterval: 60000});
  const d = q.data;
  if (q.isError) {
    return (
      <Card>
        <Empty text="Your money, habits and tasks appear here once the EDITH backend is reachable." />
      </Card>
    );
  }
  if (!d) return null;

  const habits = d.habits.today;
  const doneHabits = habits.filter(h => h.status === 'completed').length;
  const bestStreak = Math.max(0, ...habits.map(h => h.streak));
  const today = d.money.today;
  const week = d.money.week;
  const prod = d.productivity;
  const topCat = week.by_category[0];

  return (
    <View style={styles.wrap}>
      <View style={styles.tiles}>
        <Tile
          icon={Wallet}
          color={Colors.teal}
          label="SPENT TODAY"
          value={fmtMoney(today.expense)}
          sub={today.income ? `${fmtMoney(today.income)} received` : `${today.count} entr${today.count === 1 ? 'y' : 'ies'}`}
          onPress={() => go('money')}
        />
        <Tile
          icon={TrendingDown}
          color={Colors.sky}
          label="THIS WEEK"
          value={fmtMoney(week.expense)}
          sub={topCat ? `Most on ${topCat.category}` : 'No spending yet'}
          onPress={() => go('money')}
        />
        <Tile
          icon={Flame}
          color={Colors.amber}
          label="HABITS"
          value={habits.length ? `${doneHabits}/${habits.length}` : '0'}
          sub={habits.length ? (bestStreak ? `Best streak ${bestStreak} day${bestStreak === 1 ? '' : 's'}` : `${doneHabits} done today`) : 'None tracked yet'}
          onPress={() => go('habits')}
        />
        <Tile
          icon={Clock3}
          color={Colors.cyan}
          label="PRODUCTIVE"
          value={`${Math.round(prod.today.total * 10) / 10} h`}
          sub={`${Math.round(prod.week.total * 10) / 10} h this week`}
          onPress={() => go('habits')}
        />
        <Tile
          icon={ListTodo}
          color={d.tasks.overdue.length ? Colors.red : Colors.lime}
          label="TASKS"
          value={String(d.tasks.pending.length)}
          sub={d.tasks.overdue.length ? `${d.tasks.overdue.length} overdue` : 'pending'}
          onPress={() => go('tasks')}
        />
        <Tile
          icon={Bell}
          color={Colors.sky}
          label="INBOX"
          value={String(d.notifications_unread)}
          sub="unread"
          onPress={() => go('inbox')}
        />
      </View>

      <View style={styles.grid}>
        <SpendChart d={d} />

        <Card style={styles.cell}>
          <SectionTitle title="Habits today" right={<Chip label={`${d.habits.week.overall}% this week`} />} />
          {habits.length === 0 ? <Empty text='Say "studied 2 hours" or "read 20 pages" to start a habit.' /> : null}
          {habits.slice(0, 5).map((h, i) => (
            <View key={h.id} style={{paddingVertical: 6}}>
              <View style={kitStyles.row}>
                <Text style={[kitStyles.rowTitle, {flex: 1}]} numberOfLines={1}>
                  {h.name}
                </Text>
                {h.streak ? (
                  <Text style={[kitStyles.rowSub, {color: Colors.amber}]}>🔥 {h.streak}</Text>
                ) : null}
                <Text style={kitStyles.rowSub}>
                  {Math.round(h.today * 100) / 100}/{h.daily_target} {h.unit}
                </Text>
              </View>
              <View style={{marginTop: 5}}>
                <ProgressBar
                  percent={h.percent}
                  color={h.status === 'completed' ? Colors.lime : ChartPalette[i % ChartPalette.length]}
                  height={5}
                />
              </View>
            </View>
          ))}
        </Card>

        <Card style={styles.cell}>
          <SectionTitle title="Tasks & reminders" />
          {d.tasks.pending.length === 0 && d.tasks.reminders.length === 0 ? (
            <Empty text='Nothing pending. Try "remind me to call mom at 6 PM".' />
          ) : null}
          {d.tasks.overdue.slice(0, 3).map(t => (
            <View key={t.id} style={styles.line}>
              <View style={[styles.lineDot, {backgroundColor: Colors.red}]} />
              <Text style={[kitStyles.rowTitle, {flex: 1}]} numberOfLines={1}>
                {t.title}
              </Text>
              <Text style={[kitStyles.rowSub, {color: Colors.red}]}>overdue</Text>
            </View>
          ))}
          {d.tasks.reminders.slice(0, 4).map(r => (
            <View key={r.id} style={styles.line}>
              <View style={[styles.lineDot, {backgroundColor: Colors.cyan}]} />
              <Text style={[kitStyles.rowTitle, {flex: 1}]} numberOfLines={1}>
                {r.message}
              </Text>
              <Text style={kitStyles.rowSub}>{shortDateTime(r.trigger_at)}</Text>
            </View>
          ))}
          {d.tasks.pending
            .filter(t => !d.tasks.reminders.some(r => r.task_id === t.id) && !d.tasks.overdue.some(o => o.id === t.id))
            .slice(0, 3)
            .map(t => (
              <View key={t.id} style={styles.line}>
                <View style={[styles.lineDot, {backgroundColor: Colors.textMuted}]} />
                <Text style={[kitStyles.rowTitle, {flex: 1}]} numberOfLines={1}>
                  {t.title}
                </Text>
                <Text style={kitStyles.rowSub}>{t.priority}</Text>
              </View>
            ))}
        </Card>

        <Card style={styles.cell}>
          <SectionTitle title="Goals" right={<Target size={15} color={Colors.textMuted} />} />
          {d.goals.length === 0 ? <Empty text='No goals yet. Try "my goal is to save ₹10,000 by March".' /> : null}
          {d.goals.slice(0, 4).map((g, i) => (
            <Pressable key={g.id} onPress={() => go('goals')} style={{paddingVertical: 6}}>
              <View style={kitStyles.row}>
                <Text style={[kitStyles.rowTitle, {flex: 1}]} numberOfLines={1}>
                  {g.title}
                </Text>
                <Text style={[kitStyles.rowSub, {color: g.percent >= 100 ? Colors.lime : Colors.cyan}]}>{Math.round(g.percent)}%</Text>
              </View>
              <View style={{marginTop: 5}}>
                <ProgressBar percent={g.percent} color={g.percent >= 100 ? Colors.lime : ChartPalette[(i + 2) % ChartPalette.length]} height={5} />
              </View>
            </Pressable>
          ))}
        </Card>

        <Card style={styles.cell}>
          <SectionTitle title="Today's timeline" right={<Activity size={15} color={Colors.textMuted} />} />
          {d.timeline.length === 0 ? <Empty text="Things you log today show up here in order." /> : null}
          {d.timeline.slice(-8).reverse().map(t => (
            <View key={t.type + t.id} style={styles.tlRow}>
              <Text style={styles.tlTime}>
                {new Date(t.at).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})}
              </Text>
              <View style={styles.tlRail}>
                <View
                  style={[
                    styles.tlDot,
                    {backgroundColor: t.type === 'money' ? Colors.teal : t.type === 'habit' ? Colors.amber : t.type === 'journal' ? Colors.sky : Colors.cyan},
                  ]}
                />
              </View>
              <Text style={[kitStyles.rowTitle, {flex: 1, fontWeight: '500'}]} numberOfLines={2}>
                {t.title}
              </Text>
            </View>
          ))}
        </Card>

        <View style={styles.cell}>
          <PcHealthCard compact />
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {gap: 14},
  tiles: {flexDirection: 'row', flexWrap: 'wrap', gap: 10},
  tile: {
    flexGrow: 1,
    flexBasis: 150,
    minWidth: 140,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    borderRadius: Radii.lg,
    padding: 14,
  },
  tileIcon: {width: 30, height: 30, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginBottom: 10},
  tileLabel: {fontSize: 10, fontWeight: '800', letterSpacing: 0.9, color: Colors.textMuted},
  tileValue: {fontSize: 24, fontWeight: '600', color: Colors.textPrimary, marginTop: 4, letterSpacing: -0.6},
  tileSub: {fontSize: 11.5, color: Colors.textMuted, marginTop: 2},
  grid: {flexDirection: 'row', flexWrap: 'wrap', gap: 14, alignItems: 'flex-start'},
  wide: {flexGrow: 2, flexBasis: 520, minWidth: 0},
  cell: {flexGrow: 1, flexBasis: 300, minWidth: 0},
  chart: {flexDirection: 'row', alignItems: 'flex-end', height: 140, gap: 3, marginTop: 4},
  chartCol: {flex: 1, alignItems: 'center', height: '100%', justifyContent: 'flex-end'},
  chartBars: {flex: 1, width: '100%', flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center', gap: 2},
  chartBar: {width: '42%', maxWidth: 16, borderRadius: 4},
  chartLabel: {fontSize: 9.5, color: Colors.textMuted, marginTop: 4},
  legendDot: {width: 8, height: 8, borderRadius: 2},
  line: {flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6},
  lineDot: {width: 7, height: 7, borderRadius: 4},
  tlRow: {flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 5},
  tlTime: {width: 62, fontSize: 11, color: Colors.textMuted, textAlign: 'right'},
  tlRail: {width: 10, alignItems: 'center'},
  tlDot: {width: 8, height: 8, borderRadius: 4},
});

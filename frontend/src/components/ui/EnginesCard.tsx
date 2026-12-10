import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {useQuery, useQueryClient} from '@tanstack/react-query';
import {Cloud, HardDrive, Sparkles, Wifi, WifiOff} from 'lucide-react-native';
import {Colors, Radii, Typography} from '../../theme/tokens';
import {GlassCard} from './GlassCard';
import {api} from '../../api/client';
import {useSystemStore} from '../../stores/systemStore';
import {RoutingMode} from '../../types';

const MODES: {mode: RoutingMode; label: string; hint: string; Icon: any; color: string}[] = [
  {
    mode: 'auto',
    label: 'Auto',
    hint: 'Private & quick questions stay local. News, live facts and heavy tasks go online.',
    Icon: Sparkles,
    color: Colors.teal,
  },
  {
    mode: 'offline',
    label: 'Offline',
    hint: 'Everything stays on this PC. Cloud is only used if the local model is down.',
    Icon: HardDrive,
    color: Colors.teal,
  },
  {
    mode: 'online',
    label: 'Online',
    hint: 'Cloud models answer first. The local model takes over when the internet drops.',
    Icon: Cloud,
    color: Colors.sky,
  },
];

/** Live view + control of the offline (local) and online (cloud) AI engines. */
export const EnginesCard: React.FC = () => {
  const qc = useQueryClient();
  const isConnected = useSystemStore(s => s.isConnected);
  const setRouting = useSystemStore(s => s.setRouting);

  const {data} = useQuery({
    queryKey: ['routing'],
    queryFn: () => api.getRouting(),
    enabled: isConnected,
    refetchInterval: 15000,
  });

  const mode = data?.mode ?? useSystemStore.getState().routingMode;
  const active = MODES.find(m => m.mode === mode) ?? MODES[0];

  const choose = async (m: RoutingMode) => {
    setRouting({routingMode: m});
    try {
      const r = await api.setRouting(m);
      setRouting({
        routingMode: r.mode,
        internet: r.internet,
        localEngine: r.local_engine,
        localModel: r.local_model,
      });
      qc.setQueryData(['routing'], r);
      qc.invalidateQueries({queryKey: ['models']});
    } catch {}
  };

  const last = data?.last_route;

  return (
    <GlassCard style={styles.card}>
      <View style={styles.headRow}>
        <Text style={Typography.h2}>AI Engines</Text>
        <Text style={styles.caption}>Answer routing</Text>
      </View>

      <View style={styles.engineRow}>
        <View style={styles.engine}>
          <HardDrive size={16} color={data?.local_engine ? Colors.teal : Colors.textDim} />
          <View style={styles.engineText}>
            <Text style={styles.engineTitle}>Offline · local</Text>
            <Text numberOfLines={1} style={styles.engineSub}>
              {data?.local_engine ? data?.local_model : 'Ollama not running'}
            </Text>
          </View>
          <View style={[styles.dot, {backgroundColor: data?.local_engine ? Colors.lime : Colors.red}]} />
        </View>

        <View style={styles.engine}>
          {data?.internet ? (
            <Wifi size={16} color={Colors.sky} />
          ) : (
            <WifiOff size={16} color={Colors.textDim} />
          )}
          <View style={styles.engineText}>
            <Text style={styles.engineTitle}>Online · cloud</Text>
            <Text numberOfLines={1} style={styles.engineSub}>
              {data?.internet ? 'Groq → Gemini' : 'No internet'}
            </Text>
          </View>
          <View style={[styles.dot, {backgroundColor: data?.internet ? Colors.lime : Colors.red}]} />
        </View>
      </View>

      <View style={styles.segment}>
        {MODES.map(m => {
          const selected = m.mode === mode;
          return (
            <Pressable
              key={m.mode}
              accessibilityRole="radio"
              accessibilityState={{selected}}
              onPress={() => choose(m.mode)}
              style={[
                styles.segBtn,
                selected && {backgroundColor: m.color + '22', borderColor: m.color + '88'},
              ]}>
              <m.Icon size={13} color={selected ? m.color : Colors.textMuted} />
              <Text style={[styles.segText, selected && {color: m.color}]}>{m.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <Text style={styles.hint}>{active.hint}</Text>

      {last && (
        <Text numberOfLines={2} style={styles.last}>
          Last answer: {last.mode === 'online_cloud' ? 'online' : last.mode === 'offline_local' ? 'offline' : 'unavailable'} ·{' '}
          {last.model} — {last.reason}
        </Text>
      )}
    </GlassCard>
  );
};

const styles = StyleSheet.create({
  card: {padding: 16, gap: 12},
  headRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between'},
  caption: {...Typography.caption},
  engineRow: {flexDirection: 'row', flexWrap: 'wrap', gap: 10},
  engine: {
    flexGrow: 1,
    flexBasis: 220,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: Radii.md,
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  engineText: {flex: 1, minWidth: 0},
  engineTitle: {fontSize: 12.5, fontWeight: '600', color: Colors.textPrimary},
  engineSub: {fontSize: 11.5, color: Colors.textMuted, marginTop: 2},
  dot: {width: 8, height: 8, borderRadius: 4},
  segment: {
    flexDirection: 'row',
    gap: 4,
    padding: 3,
    borderRadius: Radii.full,
    backgroundColor: Colors.bgInput,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    alignSelf: 'flex-start',
  },
  segBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 32,
    paddingHorizontal: 14,
    borderRadius: Radii.full,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  segText: {fontSize: 12.5, fontWeight: '600', color: Colors.textMuted},
  hint: {...Typography.body, fontSize: 12},
  last: {fontSize: 11.5, color: Colors.textMuted},
});

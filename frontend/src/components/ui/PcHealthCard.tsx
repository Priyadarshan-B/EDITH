/** PC Health: CPU, RAM, GPU, drives, battery and temperatures, with plain-language warnings. */
import React from 'react';
import {ActivityIndicator, StyleSheet, Text, View} from 'react-native';
import {useQuery} from '@tanstack/react-query';
import {AlertTriangle} from 'lucide-react-native';
import {Colors, loadColor} from '../../theme/tokens';
import {desktopApi} from '../../api/life';
import {Card, ProgressBar, SectionTitle, kitStyles} from './Kit';

const Meter: React.FC<{label: string; percent: number; detail: string}> = ({label, percent, detail}) => (
  <View style={styles.meter}>
    <View style={kitStyles.row}>
      <Text style={styles.meterLabel}>{label}</Text>
      <View style={{flex: 1}} />
      <Text style={[styles.meterPct, {color: loadColor(percent)}]}>{Math.round(percent)}%</Text>
    </View>
    <ProgressBar percent={percent} color={loadColor(percent)} height={6} />
    <Text style={styles.meterDetail} numberOfLines={1}>
      {detail}
    </Text>
  </View>
);

export const PcHealthCard: React.FC<{compact?: boolean}> = ({compact}) => {
  const q = useQuery({queryKey: ['desktop', 'health'], queryFn: desktopApi.health, refetchInterval: 15000});
  const h = q.data;
  return (
    <Card>
      <SectionTitle
        title="PC health"
        hint={h ? `Up ${Math.round(h.uptime_hours)} h${h.battery ? ` · battery ${h.battery.percent}%${h.battery.plugged ? ' (charging)' : ''}` : ''}` : undefined}
      />
      {q.isLoading ? <ActivityIndicator color={Colors.cyan} /> : null}
      {q.isError ? <Text style={kitStyles.rowSub}>PC health is unavailable while the backend is offline.</Text> : null}
      {h ? (
        <>
          {h.warnings.map(w => (
            <View key={w} style={styles.warn}>
              <AlertTriangle size={13} color={Colors.amber} />
              <Text style={styles.warnText}>{w}</Text>
            </View>
          ))}
          <View style={styles.grid}>
            <Meter label="CPU" percent={h.cpu_percent} detail={`${h.cpu_count} threads${h.cpu_freq_mhz ? ` · ${h.cpu_freq_mhz} MHz` : ''}`} />
            <Meter label="Memory" percent={h.ram.percent} detail={`${h.ram.used_gb} of ${h.ram.total_gb} GB`} />
            {h.gpu ? (
              <Meter
                label="GPU"
                percent={(100 * h.gpu.mem_used_mb) / Math.max(1, h.gpu.mem_total_mb)}
                detail={`${h.gpu.name.replace('NVIDIA GeForce ', '')} · ${h.gpu.util_percent}% busy${h.gpu.temp_c ? ` · ${Math.round(h.gpu.temp_c)}°C` : ''}`}
              />
            ) : null}
            {(compact ? h.disks.slice(0, 2) : h.disks).map(d => (
              <Meter key={d.mount} label={`Drive ${d.mount.replace('\\', '')}`} percent={d.percent} detail={`${d.free_gb} GB free of ${d.total_gb} GB`} />
            ))}
          </View>
          {!compact && h.top_memory.length ? (
            <Text style={[kitStyles.rowSub, {marginTop: 8}]}>
              Using most memory: {h.top_memory.slice(0, 4).map(p => `${p.name} (${p.mb} MB)`).join(', ')}
            </Text>
          ) : null}
        </>
      ) : null}
    </Card>
  );
};

const styles = StyleSheet.create({
  grid: {flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 4},
  meter: {flexGrow: 1, flexBasis: 150, minWidth: 0, gap: 5},
  meterLabel: {fontSize: 12, fontWeight: '700', color: Colors.textSecondary},
  meterPct: {fontSize: 13, fontWeight: '700'},
  meterDetail: {fontSize: 11, color: Colors.textMuted},
  warn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 8,
    borderRadius: 8,
    backgroundColor: Colors.amberDim,
    marginBottom: 8,
  },
  warnText: {fontSize: 12, color: Colors.amber, flex: 1},
});

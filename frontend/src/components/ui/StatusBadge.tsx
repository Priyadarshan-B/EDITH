import React, {useEffect, useRef} from 'react';
import {Animated, Platform, StyleSheet, Text, View} from 'react-native';
import {Activity, AlertTriangle, Pause} from 'lucide-react-native';
import {Colors, Radii} from '../../theme/tokens';

interface StatusBadgeProps {
  status: 'RUNNING' | 'IDLED' | 'FAILED' | 'LIVE' | string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({status}) => {
  const normalized = status.toUpperCase();
  const isRunning = normalized === 'RUNNING';
  const isFailed = normalized === 'FAILED';
  const isLive = normalized === 'LIVE';
  const pulse = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!isLive && !isRunning) {
      pulse.setValue(1);
      return;
    }
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.45,
          duration: 900,
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(pulse, {
          toValue: 1,
          duration: 900,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [isLive, isRunning, pulse]);

  if (isLive) {
    return (
      <View style={styles.liveRow}>
        <Animated.View style={[styles.liveDot, {opacity: pulse}]} />
        <Text style={styles.liveText}>LIVE</Text>
      </View>
    );
  }

  const bg = isRunning
    ? 'rgba(45, 212, 191, 0.14)'
    : isFailed
      ? Colors.redDim
      : 'rgba(148, 163, 184, 0.10)';

  const border = isRunning
    ? 'rgba(45, 212, 191, 0.45)'
    : isFailed
      ? Colors.borderDanger
      : Colors.borderSubtle;

  const fg = isRunning
    ? Colors.teal
    : isFailed
      ? Colors.red
      : Colors.textSecondary;

  return (
    <View style={[styles.badge, {backgroundColor: bg, borderColor: border}]}>
      <Animated.View style={{opacity: pulse}}>
        {isRunning ? (
          <Activity size={11} color={fg} />
        ) : isFailed ? (
          <AlertTriangle size={11} color={fg} />
        ) : (
          <Pause size={10} color={fg} />
        )}
      </Animated.View>
      <Text style={[styles.label, {color: fg}]}>{normalized}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: Radii.sm,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  label: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  liveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: Colors.teal,
  },
  liveText: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 1.1,
    color: Colors.teal,
  },
});

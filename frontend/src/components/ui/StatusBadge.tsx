import React, {useEffect} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import {Activity, AlertTriangle, Pause} from 'lucide-react-native';
import {Colors, Radii} from '../../theme/tokens';

interface StatusBadgeProps {
  status: 'RUNNING' | 'IDLED' | 'FAILED' | 'LIVE' | string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({status}) => {
  const normalized = status.toUpperCase();
  const pulse = useSharedValue(1);

  useEffect(() => {
    if (normalized === 'RUNNING' || normalized === 'LIVE') {
      pulse.value = withRepeat(
        withSequence(
          withTiming(0.45, {duration: 900}),
          withTiming(1, {duration: 900}),
        ),
        -1,
        false,
      );
    } else {
      pulse.value = 1;
    }
  }, [normalized, pulse]);

  const pulseStyle = useAnimatedStyle(() => ({
    opacity: pulse.value,
  }));

  if (normalized === 'LIVE') {
    return (
      <View style={styles.liveRow}>
        <Animated.View style={[styles.liveDot, pulseStyle]} />
        <Text style={styles.liveText}>LIVE</Text>
      </View>
    );
  }

  const isRunning = normalized === 'RUNNING';
  const isFailed = normalized === 'FAILED';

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
      <Animated.View style={pulseStyle}>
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

import React, {useEffect} from 'react';
import {StyleSheet, View} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import {Colors} from '../../theme/tokens';

interface LiveWaveformProps {
  active?: boolean;
  audioLevel?: number;
  bars?: number;
  color?: string;
}

const WaveBar: React.FC<{
  index: number;
  active: boolean;
  audioLevel: number;
  color: string;
}> = ({index, active, audioLevel, color}) => {
  const height = useSharedValue(4);

  useEffect(() => {
    if (!active) {
      height.value = withTiming(3, {duration: 240});
      return;
    }
    const baseMax = 6 + ((index * 7) % 12) + Math.round((audioLevel / 100) * 10);
    height.value = withDelay(
      index * 45,
      withRepeat(
        withSequence(
          withTiming(baseMax, {duration: 380}),
          withTiming(4, {duration: 380}),
        ),
        -1,
        true,
      ),
    );
  }, [active, audioLevel, index, height]);

  const style = useAnimatedStyle(() => ({
    height: height.value,
  }));

  return <Animated.View style={[styles.bar, {backgroundColor: color}, style]} />;
};

export const LiveWaveform: React.FC<LiveWaveformProps> = ({
  active = true,
  audioLevel = 0,
  bars = 14,
  color = Colors.teal,
}) => {
  return (
    <View style={styles.row}>
      {Array.from({length: bars}).map((_, i) => (
        <WaveBar
          key={i}
          index={i}
          active={active}
          audioLevel={audioLevel}
          color={color}
        />
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2.5,
    height: 22,
  },
  bar: {
    width: 2,
    borderRadius: 1,
  },
});

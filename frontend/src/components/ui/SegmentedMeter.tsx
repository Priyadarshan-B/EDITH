import React, {useEffect} from 'react';
import {StyleSheet, View} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import {Colors} from '../../theme/tokens';

interface SegmentedMeterProps {
  /** Percentage 0..100 */
  percent: number;
  segments?: number;
  width?: number;
  height?: number;
  activeColor?: string;
}

const MeterSegment: React.FC<{
  index: number;
  total: number;
  filledCount: number;
  activeColor: string;
  width: number;
}> = ({index, total, filledCount, activeColor, width}) => {
  // Top index is (total - 1), bottom index is 0
  const positionFromBottom = total - 1 - index;
  const isActive = positionFromBottom < filledCount;
  const opacity = useSharedValue(isActive ? 1 : 0.16);

  useEffect(() => {
    opacity.value = withTiming(isActive ? 1 : 0.16, {duration: 380});
  }, [isActive, opacity]);

  const animStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  return (
    <Animated.View
      style={[
        styles.bar,
        {
          width,
          backgroundColor: isActive ? activeColor : Colors.textMuted,
        },
        animStyle,
      ]}
    />
  );
};

export const SegmentedMeter: React.FC<SegmentedMeterProps> = ({
  percent,
  segments = 9,
  width = 18,
  height = 42,
  activeColor = Colors.cyan,
}) => {
  const clamped = Math.max(0, Math.min(100, percent));
  const filledCount = Math.round((clamped / 100) * segments);

  return (
    <View style={[styles.container, {height}]}>
      {Array.from({length: segments}).map((_, idx) => (
        <MeterSegment
          key={idx}
          index={idx}
          total={segments}
          filledCount={filledCount}
          activeColor={activeColor}
          width={width}
        />
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  bar: {
    height: 2.5,
    borderRadius: 1.5,
  },
});

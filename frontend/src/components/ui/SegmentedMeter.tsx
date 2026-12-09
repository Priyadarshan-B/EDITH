import React from 'react';
import {StyleSheet, View} from 'react-native';
import {Colors} from '../../theme/tokens';

interface SegmentedMeterProps {
  /** Percentage 0..100 */
  percent: number;
  segments?: number;
  width?: number;
  height?: number;
  activeColor?: string;
}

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
      {Array.from({length: segments}).map((_, idx) => {
        const positionFromBottom = segments - 1 - idx;
        const isActive = positionFromBottom < filledCount;
        return (
          <View
            key={idx}
            style={[
              styles.bar,
              {
                width,
                opacity: isActive ? 1 : 0.16,
                backgroundColor: isActive ? activeColor : Colors.textMuted,
              },
            ]}
          />
        );
      })}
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

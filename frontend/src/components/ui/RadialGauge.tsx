import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {PieChart} from 'react-native-gifted-charts';
import {Colors} from '../../theme/tokens';

interface RadialGaugeProps {
  percent: number;
  size?: number;
  color?: string;
}

export const RadialGauge: React.FC<RadialGaugeProps> = ({
  percent,
  size = 44,
  color = Colors.teal,
}) => {
  const clamped = Math.max(0, Math.min(100, percent));
  const radius = size / 2;
  const innerRadius = Math.max(10, radius - Math.max(4, size * 0.13));

  const pieData = [
    {value: Math.max(0.01, clamped), color},
    {value: Math.max(0.01, 100 - clamped), color: Colors.borderSubtle},
  ];

  return (
    <View style={[styles.wrap, {width: size, height: size}]}>
      <PieChart
        donut
        radius={radius}
        innerRadius={innerRadius}
        innerCircleColor={Colors.bgCard}
        data={pieData}
        isAnimated={false}
        centerLabelComponent={() => (
          <Text style={[styles.label, size >= 60 && {fontSize: 13}]}>
            {Math.round(clamped)}%
          </Text>
        )}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    fontSize: 9.5,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
});

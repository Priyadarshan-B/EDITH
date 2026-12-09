import React, {useMemo} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {LineChart} from 'react-native-gifted-charts';
import {Colors} from '../../theme/tokens';

interface SeriesPoint {
  label: string;
  value: number;
}

interface SteppedUsageChartProps {
  series: SeriesPoint[];
  width?: number;
  height?: number;
}

export const SteppedUsageChart: React.FC<SteppedUsageChartProps> = ({
  series,
  width = 270,
  height = 112,
}) => {
  const chartData = useMemo(() => {
    const src =
      series.length > 0
        ? series
        : [
            {label: '01', value: 12},
            {label: '05', value: 48},
            {label: '06', value: 150},
            {label: '07', value: 64},
            {label: '11', value: 92},
          ];
    return src.map(d => ({
      value: d.value,
      label: d.label,
      dataPointText: '',
    }));
  }, [series]);

  const spacing = useMemo(() => {
    const count = Math.max(2, chartData.length);
    return Math.max(18, Math.floor((width - 36) / (count - 1)));
  }, [chartData.length, width]);

  return (
    <View style={[styles.wrap, {width}]}>
      <LineChart
        data={chartData}
        width={Math.max(180, width - 24)}
        height={Math.max(78, height - 24)}
        stepChart
        areaChart
        isAnimated={false}
        color={Colors.teal}
        thickness={2}
        startFillColor="rgba(45, 212, 191, 0.28)"
        endFillColor="rgba(45, 212, 191, 0.02)"
        startOpacity={0.5}
        endOpacity={0.05}
        dataPointsColor={Colors.lime}
        dataPointsRadius={3}
        spacing={spacing}
        initialSpacing={10}
        hideYAxisText
        yAxisThickness={0}
        xAxisColor={Colors.borderSubtle}
        rulesColor="rgba(27, 37, 49, 0.65)"
        rulesType="dashed"
        noOfSections={3}
        xAxisLabelTextStyle={styles.xLabel}
        pointerConfig={{
          pointerStripColor: Colors.lime,
          pointerStripWidth: 1,
          pointerColor: Colors.lime,
          radius: 4,
          pointerLabelWidth: 70,
          pointerLabelHeight: 32,
          activatePointersOnLongPress: false,
          autoAdjustPointerLabelPosition: true,
          pointerLabelComponent: (items: any[]) => (
            <View style={styles.tooltip}>
              <Text style={styles.tooltipText}>
                {items?.[0]?.value ?? 0}
              </Text>
            </View>
          ),
        }}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    overflow: 'hidden',
    paddingVertical: 4,
  },
  xLabel: {
    color: Colors.textMuted,
    fontSize: 9.5,
  },
  tooltip: {
    backgroundColor: 'rgba(16, 22, 30, 0.95)',
    borderWidth: 1,
    borderColor: Colors.lime,
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    alignItems: 'center',
  },
  tooltipText: {
    color: Colors.lime,
    fontSize: 10.5,
    fontWeight: '700',
  },
});

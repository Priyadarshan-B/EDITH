import React, {useMemo, useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import Svg, {Circle, Line, Path, Rect} from 'react-native-svg';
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
  const data = useMemo(
    () =>
      series.length > 0
        ? series
        : [
            {label: '01', value: 12},
            {label: '05', value: 48},
            {label: '06', value: 150},
            {label: '07', value: 64},
            {label: '11', value: 92},
          ],
    [series],
  );

  // Default selected point to peak index
  const peakIdx = useMemo(() => {
    let maxVal = -1;
    let idx = 0;
    data.forEach((d, i) => {
      if (d.value >= maxVal) {
        maxVal = d.value;
        idx = i;
      }
    });
    return idx;
  }, [data]);

  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const activeIdx = selectedIdx !== null && selectedIdx < data.length ? selectedIdx : peakIdx;

  const padX = 12;
  const padTop = 26;
  const padBottom = 18;
  const chartW = Math.max(100, width - padX * 2);
  const chartH = Math.max(40, height - padTop - padBottom);
  const maxVal = Math.max(10, ...data.map(d => d.value));

  const coords = useMemo(() => {
    const stepW = data.length > 1 ? chartW / (data.length - 1) : chartW;
    return data.map((pt, i) => ({
      x: padX + i * stepW,
      y: padTop + chartH - (pt.value / maxVal) * chartH,
      label: pt.label,
      value: pt.value,
    }));
  }, [data, chartW, chartH, maxVal]);

  // Stepped orthogonal path matching the uploaded screenshot's Usage chart
  const steppedPath = useMemo(() => {
    if (coords.length === 0) return '';
    let d = `M ${coords[0].x} ${coords[0].y}`;
    for (let i = 1; i < coords.length; i++) {
      const prev = coords[i - 1];
      const curr = coords[i];
      const midX = (prev.x + curr.x) / 2;
      d += ` L ${midX} ${prev.y} L ${midX} ${curr.y} L ${curr.x} ${curr.y}`;
    }
    return d;
  }, [coords]);

  const activePoint = coords[activeIdx] || coords[0];
  const labelIndices = useMemo(() => {
    if (coords.length <= 5) return coords.map((_, i) => i);
    return [
      0,
      Math.floor(coords.length * 0.25),
      Math.floor(coords.length * 0.5),
      Math.floor(coords.length * 0.75),
      coords.length - 1,
    ];
  }, [coords]);

  return (
    <View style={styles.wrap}>
      <Svg width={width} height={height}>
        {/* Horizontal dashed reference grid */}
        {[0.25, 0.5, 0.75, 1].map((ratio, idx) => {
          const gy = padTop + chartH * ratio;
          return (
            <Line
              key={idx}
              x1={padX}
              y1={gy}
              x2={width - padX}
              y2={gy}
              stroke={Colors.borderSubtle}
              strokeWidth={1}
              strokeDasharray="2 3"
            />
          );
        })}

        {/* Vertical drop line from active point */}
        {activePoint && (
          <Line
            x1={activePoint.x}
            y1={activePoint.y}
            x2={activePoint.x}
            y2={padTop + chartH}
            stroke={Colors.lime}
            strokeWidth={1}
            strokeOpacity={0.55}
          />
        )}

        {/* Stepped Line */}
        <Path
          d={steppedPath}
          stroke={Colors.textSecondary}
          strokeWidth={1.6}
          fill="none"
        />

        {/* Active Highlight Square + Tooltip Box */}
        {activePoint && (
          <>
            <Rect
              x={activePoint.x - 18}
              y={Math.max(2, activePoint.y - 22)}
              width={36}
              height={16}
              rx={3}
              fill="rgba(190, 242, 100, 0.22)"
              stroke={Colors.lime}
              strokeWidth={0.8}
            />
            <Circle
              cx={activePoint.x}
              cy={activePoint.y}
              r={3.5}
              fill={Colors.lime}
            />
          </>
        )}
      </Svg>

      {/* Crisp native text tooltip value aligned over active point */}
      {activePoint && (
        <Text
          style={[
            styles.tooltipText,
            {
              left: Math.max(4, Math.min(width - 40, activePoint.x - 16)),
              top: Math.max(3, activePoint.y - 21),
            },
          ]}>
          {activePoint.value}
        </Text>
      )}

      {/* Interactive X-axis labels */}
      <View style={[styles.xAxisRow, {width}]}>
        {labelIndices.map(idx => {
          const pt = coords[idx];
          const isActive = idx === activeIdx;
          return (
            <Pressable
              key={idx}
              onPress={() => setSelectedIdx(idx)}
              style={styles.xTickBtn}>
              <Text style={[styles.xTickText, isActive && styles.xTickActive]}>
                {pt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    position: 'relative',
  },
  tooltipText: {
    position: 'absolute',
    width: 32,
    textAlign: 'center',
    fontSize: 10,
    fontWeight: '700',
    color: Colors.lime,
  },
  xAxisRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    marginTop: 2,
  },
  xTickBtn: {
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  xTickText: {
    fontSize: 10,
    color: Colors.textMuted,
    fontWeight: '500',
  },
  xTickActive: {
    color: Colors.lime,
    fontWeight: '700',
  },
});

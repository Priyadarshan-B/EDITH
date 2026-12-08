import React, {useEffect, useMemo} from 'react';
import {StyleSheet, View} from 'react-native';
import Svg, {Circle, Defs, Line, RadialGradient, Stop} from 'react-native-svg';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import {Colors} from '../../theme/tokens';

interface ParticleOrbProps {
  size?: number;
  variant?: 'active' | 'idle' | 'failed' | 'speaking' | 'listening';
  audioLevel?: number;
}

interface SpherePoint {
  x: number;
  y: number;
  z: number;
  r: number;
  hasFiber: boolean;
}

function generateFibonacciSphere(count: number): SpherePoint[] {
  const pts: SpherePoint[] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i++) {
    const y = 1 - (i / (count - 1)) * 2;
    const radiusAtY = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    const x = Math.cos(theta) * radiusAtY;
    const z = Math.sin(theta) * radiusAtY;
    pts.push({
      x,
      y,
      z,
      r: i % 5 === 0 ? 2.1 : i % 2 === 0 ? 1.4 : 0.9,
      hasFiber: i % 3 === 0,
    });
  }
  return pts;
}

export const ParticleOrb: React.FC<ParticleOrbProps> = ({
  size = 156,
  variant = 'active',
  audioLevel = 0,
}) => {
  const scale = useSharedValue(1);
  const rotDeg = useSharedValue(0);

  const primaryColor =
    variant === 'failed'
      ? '#64748B'
      : variant === 'idle'
        ? '#38BDF8'
        : Colors.cyan;

  const coreColor =
    variant === 'failed'
      ? Colors.red
      : variant === 'idle'
        ? '#1E40AF'
        : Colors.teal;

  useEffect(() => {
    const speedMs =
      variant === 'speaking' || variant === 'listening'
        ? 11000
        : variant === 'active'
          ? 18000
          : 30000;

    rotDeg.value = withRepeat(
      withTiming(360, {duration: speedMs, easing: Easing.linear}),
      -1,
      false,
    );

    scale.value = withRepeat(
      withSequence(
        withTiming(variant === 'idle' ? 1.02 : 1.06, {
          duration: variant === 'speaking' ? 650 : 1800,
          easing: Easing.inOut(Easing.ease),
        }),
        withTiming(0.98, {
          duration: variant === 'speaking' ? 650 : 1800,
          easing: Easing.inOut(Easing.ease),
        }),
      ),
      -1,
      true,
    );
  }, [variant, rotDeg, scale]);

  const audioBoost = 1 + Math.min(0.18, (audioLevel / 100) * 0.18);

  const animStyle = useAnimatedStyle(() => ({
    transform: [
      {scale: scale.value * audioBoost},
      {rotate: `${rotDeg.value}deg`},
    ],
  }));

  const points = useMemo(
    () => generateFibonacciSphere(size > 110 ? 78 : 48),
    [size],
  );

  const cx = size / 2;
  const cy = size / 2;
  const R = size * 0.38;
  const focalX = cx - R * 0.62;
  const focalY = cy + R * 0.12;

  return (
    <View style={[styles.wrapper, {width: size, height: size}]}>
      <Animated.View style={animStyle}>
        <Svg width={size} height={size}>
          <Defs>
            <RadialGradient id="orbGlow" cx="38%" cy="52%" r="55%">
              <Stop offset="0%" stopColor={primaryColor} stopOpacity="0.45" />
              <Stop offset="45%" stopColor={coreColor} stopOpacity="0.16" />
              <Stop offset="100%" stopColor={Colors.bgCard} stopOpacity="0" />
            </RadialGradient>
          </Defs>

          {/* Soft ambient halo */}
          <Circle cx={cx} cy={cy} r={R * 1.24} fill="url(#orbGlow)" />

          {/* Sweeping fiber lines from bright core node */}
          {points.map((pt, idx) => {
            const px = cx + pt.x * R;
            const py = cy + pt.y * R;
            const depthAlpha = Math.max(0.12, (pt.z + 1) * 0.42);
            return (
              <React.Fragment key={idx}>
                {pt.hasFiber && variant !== 'idle' && (
                  <Line
                    x1={focalX}
                    y1={focalY}
                    x2={px}
                    y2={py}
                    stroke={primaryColor}
                    strokeWidth={0.55}
                    strokeOpacity={depthAlpha * 0.45}
                  />
                )}
                <Circle
                  cx={px}
                  cy={py}
                  r={pt.r * (size / 150)}
                  fill={pt.z > 0.25 ? '#E2F8FF' : primaryColor}
                  fillOpacity={depthAlpha}
                />
              </React.Fragment>
            );
          })}

          {/* Bright singularity flare */}
          <Circle
            cx={focalX}
            cy={focalY}
            r={size * 0.045}
            fill="#FFFFFF"
            fillOpacity={variant === 'idle' ? 0.45 : 0.92}
          />
          <Circle
            cx={focalX}
            cy={focalY}
            r={size * 0.11}
            fill={primaryColor}
            fillOpacity={variant === 'idle' ? 0.18 : 0.35}
          />
        </Svg>
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});

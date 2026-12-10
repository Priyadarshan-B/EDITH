import React, {useEffect, useRef} from 'react';
import {Animated, Platform, StyleSheet, View} from 'react-native';
import {Colors} from '../../theme/tokens';
import {useVoiceStore} from '../../stores/voiceStore';

interface LiveWaveformProps {
  active?: boolean;
  bars?: number;
  color?: string;
  reactiveAudio?: boolean;
}

const BAR_PHASES = [0.4, 0.85, 0.55, 1.0, 0.7, 0.95, 0.45, 0.8, 0.6, 0.9, 0.5, 0.75];

export const LiveWaveform: React.FC<LiveWaveformProps> = ({
  active = true,
  bars = 10,
  color = Colors.teal,
  reactiveAudio = false,
}) => {
  const audioLevel = useVoiceStore(s => (reactiveAudio ? s.audioLevel : 0));
  const phase = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!active) {
      phase.setValue(0.2);
      return;
    }
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(phase, {
          toValue: 1,
          duration: 620,
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(phase, {
          toValue: 0.25,
          duration: 620,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [active, phase]);

  const audioBoost = reactiveAudio ? 0.5 + (audioLevel / 100) * 0.8 : 1;

  return (
    <View style={styles.row}>
      {Array.from({length: bars}).map((_, i) => {
        const weight = BAR_PHASES[i % BAR_PHASES.length] * audioBoost;
        const scaleY = phase.interpolate({
          inputRange: [0, 1],
          outputRange: [0.22, Math.min(1.2, weight)],
        });
        return (
          <Animated.View
            key={i}
            style={[
              styles.bar,
              {
                backgroundColor: color,
                transform: [{scaleY}],
              },
            ]}
          />
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 20,
  },
  bar: {
    width: 2.5,
    height: 18,
    borderRadius: 1.5,
  },
});

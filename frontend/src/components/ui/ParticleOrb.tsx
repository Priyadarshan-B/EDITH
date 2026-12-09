import React from 'react';
import {Platform, StyleSheet, View} from 'react-native';
import LottieView from 'lottie-react-native';
import {Colors} from '../../theme/tokens';
import {useVoiceStore} from '../../stores/voiceStore';

const neuralOrbSource = require('../../assets/neural-orb.json');

interface ParticleOrbProps {
  size?: number;
  variant?: 'active' | 'idle' | 'failed' | 'speaking' | 'listening';
  /** When true, reads live voice level directly in this leaf component without causing screen re-renders. */
  reactiveAudio?: boolean;
}

export const ParticleOrb: React.FC<ParticleOrbProps> = ({
  size = 156,
  variant = 'active',
  reactiveAudio = false,
}) => {
  const audioLevel = useVoiceStore(s => (reactiveAudio ? s.audioLevel : 0));

  const isIdle = variant === 'idle';
  const isFailed = variant === 'failed';
  const isHot = variant === 'speaking' || variant === 'listening';

  const audioScale =
    reactiveAudio && isHot
      ? 1 + Math.min(0.14, (audioLevel / 100) * 0.14)
      : 1;
  const speed = isFailed ? 0.25 : isIdle ? 0.4 : isHot ? 1.4 : 0.9;
  const haloBg = isFailed
    ? 'rgba(239, 68, 68, 0.14)'
    : isIdle
      ? 'rgba(56, 189, 248, 0.08)'
      : 'rgba(0, 240, 255, 0.12)';

  const haloStyle = [
    styles.halo,
    {
      width: size * 0.82,
      height: size * 0.82,
      borderRadius: (size * 0.82) / 2,
      backgroundColor: haloBg,
      opacity: isIdle ? 0.45 : 0.85,
      transform: [{scale: audioScale}],
      ...(Platform.OS === 'web'
        ? {
            boxShadow: `0 0 24px ${
              isFailed ? 'rgba(239, 68, 68, 0.35)' : 'rgba(0, 240, 255, 0.28)'
            }`,
          }
        : {
            shadowColor: isFailed ? Colors.red : Colors.cyan,
            shadowOffset: {width: 0, height: 0},
            shadowOpacity: 0.35,
            shadowRadius: 16,
          }),
    },
  ];

  return (
    <View style={[styles.wrapper, {width: size, height: size}]}>
      <View style={haloStyle} />
      <View
        style={{
          width: size,
          height: size,
          opacity: isIdle ? 0.68 : 1,
          transform: [{scale: audioScale}],
        }}>
        <LottieView
          source={neuralOrbSource}
          autoPlay
          loop={!isIdle}
          speed={speed}
          style={{width: size, height: size}}
        />
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  halo: {
    position: 'absolute',
  },
});

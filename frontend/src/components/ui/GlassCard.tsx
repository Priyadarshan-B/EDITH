import React from 'react';
import {StyleSheet, View, ViewStyle} from 'react-native';
import Animated, {FadeInDown} from 'react-native-reanimated';
import {Colors, Radii} from '../../theme/tokens';

interface GlassCardProps {
  children: React.ReactNode;
  variant?: 'default' | 'featured' | 'danger';
  style?: ViewStyle | ViewStyle[];
  delay?: number;
}

export const GlassCard: React.FC<GlassCardProps> = ({
  children,
  variant = 'default',
  style,
  delay = 0,
}) => {
  const borderColor =
    variant === 'featured'
      ? Colors.borderActive
      : variant === 'danger'
        ? Colors.borderDanger
        : Colors.borderSubtle;

  return (
    <Animated.View
      entering={FadeInDown.duration(320).delay(delay)}
      style={[
        styles.card,
        {borderColor},
        variant === 'featured' && styles.featuredGlow,
        style,
      ]}>
      {variant === 'featured' && <View style={styles.topGlowStrip} />}
      {children}
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderRadius: Radii.lg,
    overflow: 'hidden',
    position: 'relative',
  },
  featuredGlow: {
    backgroundColor: '#0E171E',
    shadowColor: Colors.cyan,
    shadowOffset: {width: 0, height: 0},
    shadowOpacity: 0.18,
    shadowRadius: 18,
    elevation: 6,
  },
  topGlowStrip: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 1.5,
    backgroundColor: Colors.teal,
    opacity: 0.75,
  },
});

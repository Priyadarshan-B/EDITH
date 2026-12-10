import React from 'react';
import {StyleSheet, View, ViewStyle} from 'react-native';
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
}) => {
  const borderColor =
    variant === 'featured'
      ? Colors.borderActive
      : variant === 'danger'
        ? Colors.borderDanger
        : Colors.borderSubtle;

  return (
    <View
      style={[
        styles.card,
        {borderColor},
        variant === 'featured' && styles.featuredGlow,
        style,
      ]}>
      {variant === 'featured' && <View style={styles.topGlowStrip} />}
      {children}
    </View>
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
    backgroundColor: Colors.bgCard,
    shadowColor: Colors.cyan,
    shadowOffset: {width: 0, height: 0},
    shadowOpacity: 0.16,
    shadowRadius: 16,
    elevation: 4,
  },
  topGlowStrip: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 1.5,
    backgroundColor: Colors.teal,
    opacity: 0.85,
  },
});

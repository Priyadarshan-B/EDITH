/**
 * Small shared building blocks for the Life, Automate and Settings screens,
 * so every new card looks and behaves the same.
 */
import React from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TextInputProps,
  View,
  ViewStyle,
} from 'react-native';
import {Colors, Radii} from '../../theme/tokens';

export function confirmAction(title: string, message: string, okLabel = 'Delete'): Promise<boolean> {
  if (Platform.OS === 'web') {
    const w = (globalThis as any).window;
    return Promise.resolve(Boolean(w?.confirm ? w.confirm(`${title}\n\n${message}`) : true));
  }
  return new Promise(resolve => {
    Alert.alert(title, message, [
      {text: 'Cancel', style: 'cancel', onPress: () => resolve(false)},
      {text: okLabel, style: 'destructive', onPress: () => resolve(true)},
    ]);
  });
}

export const SectionTitle: React.FC<{title: string; hint?: string; right?: React.ReactNode}> = ({
  title,
  hint,
  right,
}) => (
  <View style={styles.sectionRow}>
    <View style={{flex: 1, minWidth: 0}}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {hint ? <Text style={styles.sectionHint}>{hint}</Text> : null}
    </View>
    {right}
  </View>
);

export const Card: React.FC<{children: React.ReactNode; style?: ViewStyle | ViewStyle[]; accent?: string}> = ({
  children,
  style,
  accent,
}) => (
  <View style={[styles.card, style]}>
    {accent ? <View style={[styles.cardAccent, {backgroundColor: accent}]} /> : null}
    {children}
  </View>
);

export const Btn: React.FC<{
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'ghost' | 'danger' | 'soft';
  icon?: React.ReactNode;
  busy?: boolean;
  disabled?: boolean;
  small?: boolean;
  style?: ViewStyle;
}> = ({label, onPress, kind = 'primary', icon, busy, disabled, small, style}) => {
  const bg =
    kind === 'primary' ? Colors.teal : kind === 'danger' ? Colors.redDim : kind === 'soft' ? Colors.tealGlow : 'transparent';
  const fg = kind === 'primary' ? Colors.textOnAccent : kind === 'danger' ? Colors.red : Colors.cyan;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({pressed}) => [
        styles.btn,
        small && styles.btnSmall,
        {backgroundColor: bg, borderColor: kind === 'ghost' ? Colors.borderStrong : 'transparent'},
        (disabled || busy) && {opacity: 0.5},
        pressed && {opacity: 0.8, transform: [{scale: 0.98}]},
        style,
      ]}>
      {busy ? <ActivityIndicator size="small" color={fg} /> : icon}
      <Text style={[styles.btnText, small && {fontSize: 12}, {color: fg}]}>{label}</Text>
    </Pressable>
  );
};

export const IconBtn: React.FC<{onPress: () => void; label: string; children: React.ReactNode; tone?: string}> = ({
  onPress,
  label,
  children,
  tone,
}) => (
  <Pressable
    onPress={onPress}
    hitSlop={8}
    accessibilityRole="button"
    accessibilityLabel={label}
    style={({pressed}) => [styles.iconBtn, tone ? {backgroundColor: tone} : null, pressed && {opacity: 0.6}]}>
    {children}
  </Pressable>
);

export const Chip: React.FC<{label: string; active?: boolean; onPress?: () => void; color?: string}> = ({
  label,
  active,
  onPress,
  color,
}) => (
  <Pressable
    onPress={onPress}
    disabled={!onPress}
    accessibilityRole={onPress ? 'button' : undefined}
    style={[
      styles.chip,
      active && {backgroundColor: Colors.tealGlow, borderColor: Colors.borderActive},
      color ? {borderColor: color + '66'} : null,
    ]}>
    <Text style={[styles.chipText, active && {color: Colors.cyan}, color ? {color} : null]}>{label}</Text>
  </Pressable>
);

export const ProgressBar: React.FC<{percent: number; color?: string; height?: number}> = ({
  percent,
  color = Colors.teal,
  height = 6,
}) => (
  <View style={[styles.track, {height, borderRadius: height}]}>
    <View
      style={{
        width: `${Math.max(0, Math.min(100, percent))}%`,
        height,
        borderRadius: height,
        backgroundColor: color,
      }}
    />
  </View>
);

export const Field: React.FC<TextInputProps & {label?: string; grow?: boolean}> = ({label, grow, style, ...rest}) => (
  <View style={[grow ? {flex: 1, minWidth: 120} : null]}>
    {label ? <Text style={styles.fieldLabel}>{label}</Text> : null}
    <TextInput
      placeholderTextColor={Colors.textDim}
      style={[styles.input, rest.multiline && {minHeight: 72, textAlignVertical: 'top'}, style]}
      {...rest}
    />
  </View>
);

export const ToggleRow: React.FC<{
  label: string;
  hint?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}> = ({label, hint, value, onChange, disabled}) => (
  <View style={styles.toggleRow}>
    <View style={{flex: 1, minWidth: 0}}>
      <Text style={styles.toggleLabel}>{label}</Text>
      {hint ? <Text style={styles.sectionHint}>{hint}</Text> : null}
    </View>
    <Switch
      value={value}
      onValueChange={onChange}
      disabled={disabled}
      trackColor={{false: Colors.borderStrong, true: Colors.teal}}
      thumbColor={value ? '#FFFFFF' : Colors.textMuted}
      // react-native-web otherwise paints a teal-green thumb/track when on
      {...(Platform.OS === 'web'
        ? ({activeThumbColor: '#FFFFFF', activeTrackColor: Colors.teal} as any)
        : {})}
      accessibilityLabel={label}
    />
  </View>
);

export const Empty: React.FC<{text: string}> = ({text}) => <Text style={styles.empty}>{text}</Text>;

export const Stat: React.FC<{label: string; value: string; color?: string; sub?: string}> = ({
  label,
  value,
  color = Colors.textPrimary,
  sub,
}) => (
  <View style={styles.stat}>
    <Text style={styles.statLabel}>{label}</Text>
    <Text style={[styles.statValue, {color}]} numberOfLines={1} adjustsFontSizeToFit>
      {value}
    </Text>
    {sub ? <Text style={styles.statSub} numberOfLines={1}>{sub}</Text> : null}
  </View>
);

export const ErrorNote: React.FC<{text: string | null}> = ({text}) =>
  text ? <Text style={styles.error}>{text}</Text> : null;

export const kitStyles = StyleSheet.create({
  row: {flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap'},
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.borderSubtle,
  },
  rowTitle: {fontSize: 13.5, color: Colors.textPrimary, fontWeight: '600'},
  rowSub: {fontSize: 11.5, color: Colors.textMuted, marginTop: 2},
  mono: {fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 12, color: Colors.textSecondary},
});

const styles = StyleSheet.create({
  sectionRow: {flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10},
  sectionTitle: {fontSize: 14, fontWeight: '700', color: Colors.textPrimary, letterSpacing: -0.1},
  sectionHint: {fontSize: 11.5, color: Colors.textMuted, marginTop: 2, lineHeight: 16},
  card: {
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    borderRadius: Radii.lg,
    padding: 14,
    overflow: 'hidden',
  },
  cardAccent: {position: 'absolute', top: 0, left: 0, right: 0, height: 2, opacity: 0.9},
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: Radii.md,
    borderWidth: 1,
  },
  btnSmall: {minHeight: 30, paddingHorizontal: 10},
  btnText: {fontSize: 13, fontWeight: '700', letterSpacing: 0.1},
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.bgCardHover,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radii.full,
    borderWidth: 1,
    borderColor: Colors.borderStrong,
    backgroundColor: Colors.bgInput,
  },
  chipText: {fontSize: 11.5, fontWeight: '600', color: Colors.textSecondary},
  track: {width: '100%', backgroundColor: Colors.borderSubtle, overflow: 'hidden'},
  fieldLabel: {fontSize: 10.5, fontWeight: '700', letterSpacing: 0.6, color: Colors.textMuted, marginBottom: 4},
  input: {
    minHeight: 40,
    borderWidth: 1,
    borderColor: Colors.borderStrong,
    borderRadius: Radii.md,
    backgroundColor: Colors.bgInput,
    color: Colors.textPrimary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13.5,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Colors.borderSubtle,
  },
  toggleLabel: {fontSize: 13.5, color: Colors.textPrimary, fontWeight: '600'},
  empty: {fontSize: 12.5, color: Colors.textMuted, paddingVertical: 10, lineHeight: 18},
  stat: {flex: 1, minWidth: 96},
  statLabel: {fontSize: 10.5, fontWeight: '700', letterSpacing: 0.7, color: Colors.textMuted},
  statValue: {fontSize: 22, fontWeight: '600', marginTop: 4, letterSpacing: -0.5},
  statSub: {fontSize: 11, color: Colors.textMuted, marginTop: 2},
  error: {fontSize: 12, color: Colors.red, marginTop: 6},
});

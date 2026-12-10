import React, {useEffect, useRef} from 'react';
import {Animated, Pressable, StyleSheet, Text, View} from 'react-native';
import {AlertTriangle, Bell, Camera, FileText, Wallet, X} from 'lucide-react-native';
import {Colors, Radii} from '../../theme/tokens';
import {useNotifyStore} from '../../stores/notifyStore';
import {LifeNotification} from '../../api/life';

const ICONS: Record<string, any> = {
  sentry: Camera,
  ocr: FileText,
  money: Wallet,
  budget: Wallet,
};

function levelColor(level: string): string {
  if (level === 'alert') return Colors.red;
  if (level === 'warn') return Colors.amber;
  return Colors.teal;
}

const Toast: React.FC<{n: LifeNotification; onOpen: (n: LifeNotification) => void}> = ({n, onOpen}) => {
  const dismiss = useNotifyStore(s => s.dismiss);
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.spring(anim, {toValue: 1, useNativeDriver: true, friction: 8}).start();
    // Alerts (sentry) stay until tapped; everything else fades on its own.
    if (n.level === 'alert') return;
    const t = setTimeout(() => dismiss(n.id), n.level === 'warn' ? 9000 : 6000);
    return () => clearTimeout(t);
  }, [anim, dismiss, n.id, n.level]);

  const color = levelColor(n.level);
  const Icon = ICONS[n.kind] || (n.level === 'info' ? Bell : AlertTriangle);
  return (
    <Animated.View
      style={[
        styles.toast,
        {borderColor: color},
        {
          opacity: anim,
          transform: [{translateY: anim.interpolate({inputRange: [0, 1], outputRange: [-18, 0]})}],
        },
      ]}>
      <Pressable
        style={styles.body}
        onPress={() => {
          dismiss(n.id);
          onOpen(n);
        }}
        accessibilityRole="button"
        accessibilityLabel={`${n.title}. Open`}>
        <View style={[styles.iconWrap, {backgroundColor: color + '22'}]}>
          <Icon size={16} color={color} />
        </View>
        <View style={styles.textCol}>
          <Text style={styles.title} numberOfLines={1}>
            {n.title}
          </Text>
          {n.body ? (
            <Text style={styles.text} numberOfLines={3}>
              {n.body}
            </Text>
          ) : null}
        </View>
      </Pressable>
      <Pressable
        onPress={() => dismiss(n.id)}
        hitSlop={10}
        style={styles.close}
        accessibilityLabel="Dismiss notification">
        <X size={14} color={Colors.textMuted} />
      </Pressable>
    </Animated.View>
  );
};

export const NotificationToasts: React.FC<{onOpen: (n: LifeNotification) => void}> = ({onOpen}) => {
  const toasts = useNotifyStore(s => s.toasts);
  if (!toasts.length) return null;
  return (
    <View style={styles.stack} pointerEvents="box-none">
      {toasts.map(n => (
        <Toast key={n.id} n={n} onOpen={onOpen} />
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  stack: {
    position: 'absolute',
    top: 64,
    left: 0,
    right: 0,
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    zIndex: 1000,
    elevation: 20,
  },
  toast: {
    width: '100%',
    maxWidth: 440,
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderRadius: Radii.lg,
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 18,
    shadowOffset: {width: 0, height: 8},
    elevation: 12,
  },
  body: {
    flex: 1,
    flexDirection: 'row',
    gap: 10,
    padding: 12,
  },
  iconWrap: {
    width: 30,
    height: 30,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textCol: {flex: 1, minWidth: 0},
  title: {fontSize: 13, fontWeight: '700', color: Colors.textPrimary},
  text: {fontSize: 12, color: Colors.textSecondary, marginTop: 2, lineHeight: 17},
  close: {padding: 10},
});

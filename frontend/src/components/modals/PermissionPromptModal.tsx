import React from 'react';
import {Modal, Pressable, StyleSheet, Text, View} from 'react-native';
import {Bell, Mic, X} from 'lucide-react-native';
import {Colors, Radii, Typography} from '../../theme/tokens';
import {GlassCard} from '../ui/GlassCard';

interface PermissionPromptModalProps {
  visible: boolean;
  kind: 'notifications' | 'mic';
  onAllow: () => void;
  onDismiss: () => void;
}

export const PermissionPromptModal: React.FC<PermissionPromptModalProps> = ({
  visible,
  kind,
  onAllow,
  onDismiss,
}) => {
  const isNotif = kind === 'notifications';
  const Icon = isNotif ? Bell : Mic;
  const title = isNotif ? 'Enable Short Alerts' : 'Enable Microphone';
  const body = isNotif
    ? 'Get brief reminders for task timers, focus sessions, and urgent alerts.'
    : 'Allow EDITH to listen silently for "Hey EDITH" while the app is open.';

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onDismiss}>
      <View style={styles.backdrop}>
        <GlassCard variant="featured" style={styles.card}>
          <View style={styles.header}>
            <View style={styles.iconWrap}>
              <Icon size={18} color={Colors.teal} />
            </View>
            <Text style={[Typography.h2, styles.title]}>{title}</Text>
            <Pressable onPress={onDismiss} hitSlop={8} accessibilityLabel="Close popup">
              <X size={18} color={Colors.textMuted} />
            </Pressable>
          </View>
          <Text style={styles.body}>{body}</Text>
          <View style={styles.actions}>
            <Pressable onPress={onDismiss} style={[styles.btn, styles.secondaryBtn]}>
              <Text style={styles.secondaryText}>Not now</Text>
            </Pressable>
            <Pressable onPress={onAllow} style={[styles.btn, styles.primaryBtn]}>
              <Text style={styles.primaryText}>Allow</Text>
            </Pressable>
          </View>
        </GlassCard>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: Colors.bgOverlay,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    padding: 18,
    gap: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconWrap: {
    width: 34,
    height: 34,
    borderRadius: Radii.md,
    backgroundColor: Colors.tealGlow,
    borderWidth: 1,
    borderColor: Colors.borderActive,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    flex: 1,
  },
  body: {
    fontSize: 13,
    lineHeight: 19,
    color: Colors.textSecondary,
  },
  actions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 4,
  },
  btn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: Radii.md,
  },
  secondaryBtn: {
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  secondaryText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textSecondary,
  },
  primaryBtn: {
    backgroundColor: Colors.teal,
  },
  primaryText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.textOnAccent,
  },
});

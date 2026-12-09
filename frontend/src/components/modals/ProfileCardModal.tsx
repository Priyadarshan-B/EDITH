import React from 'react';
import {Modal, Pressable, StyleSheet, Text, View} from 'react-native';
import {
  Activity,
  Cpu,
  PanelRight,
  Server,
  ShieldCheck,
  User,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react-native';
import {Colors, Radii, Typography} from '../../theme/tokens';
import {getApiBase} from '../../api/config';
import {useSystemStore} from '../../stores/systemStore';
import {useVoiceStore} from '../../stores/voiceStore';
import {useChatStore} from '../../stores/chatStore';
import {GlassCard} from '../ui/GlassCard';
import {StatusBadge} from '../ui/StatusBadge';

interface ProfileCardModalProps {
  visible: boolean;
  onClose: () => void;
  onOpenServerSettings: () => void;
  onOpenInspector?: () => void;
}

export const ProfileCardModal: React.FC<ProfileCardModalProps> = ({
  visible,
  onClose,
  onOpenServerSettings,
  onOpenInspector,
}) => {
  const {
    isConnected,
    operatorName,
    operatorTitle,
    hardware,
    hardwareMode,
    cpuPercent,
    ramPercent,
  } = useSystemStore();
  const {activeModel} = useChatStore();
  const {ttsEnabled, voicePack, setTtsEnabled} = useVoiceStore();

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}>
      <View style={styles.overlay}>
        <GlassCard variant="featured" style={styles.card}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.avatarRow}>
              <View style={styles.avatarLarge}>
                <User size={22} color={Colors.teal} />
              </View>
              <View style={{flex: 1, minWidth: 0}}>
                <Text style={styles.name}>{operatorName || 'BOSS'}</Text>
                <Text style={styles.role}>
                  Operator ({operatorTitle || 'Boss'})
                </Text>
              </View>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <X size={17} color={Colors.textSecondary} />
            </Pressable>
          </View>

          <View style={styles.statusRow}>
            <StatusBadge status={isConnected ? 'RUNNING' : 'FAILED'} />
            <Text numberOfLines={1} style={styles.urlText}>
              {getApiBase()}
            </Text>
          </View>

          {/* Info Grid */}
          <View style={styles.infoBox}>
            <View style={styles.infoRow}>
              <Cpu size={14} color={Colors.cyan} />
              <Text style={styles.infoLabel}>Model:</Text>
              <Text numberOfLines={1} style={styles.infoVal}>
                {activeModel}
              </Text>
            </View>
            <View style={styles.infoRow}>
              <Activity size={14} color={Colors.teal} />
              <Text style={styles.infoLabel}>Hardware:</Text>
              <Text numberOfLines={1} style={styles.infoVal}>
                {hardware?.device_name || hardwareMode}
              </Text>
            </View>
            <View style={styles.infoRow}>
              <ShieldCheck size={14} color={Colors.lime} />
              <Text style={styles.infoLabel}>Load:</Text>
              <Text style={styles.infoVal}>
                CPU {Math.round(cpuPercent)}% • RAM {Math.round(ramPercent)}%
              </Text>
            </View>
            <View style={styles.infoRow}>
              <Volume2 size={14} color={Colors.teal} />
              <Text style={styles.infoLabel}>Voice:</Text>
              <Text numberOfLines={1} style={styles.infoVal}>
                {voicePack}
              </Text>
            </View>
          </View>

          {/* Quick Actions */}
          <View style={styles.actionsCol}>
            <Pressable
              onPress={() => setTtsEnabled(!ttsEnabled)}
              style={styles.actionRowBtn}>
              {ttsEnabled ? (
                <Volume2 size={15} color={Colors.teal} />
              ) : (
                <VolumeX size={15} color={Colors.textMuted} />
              )}
              <Text style={styles.actionRowText}>
                Voice Responses: {ttsEnabled ? 'Enabled' : 'Muted'}
              </Text>
            </Pressable>

            {onOpenInspector && (
              <Pressable
                onPress={() => {
                  onClose();
                  onOpenInspector();
                }}
                style={styles.actionRowBtn}>
                <PanelRight size={15} color={Colors.teal} />
                <Text style={styles.actionRowText}>
                  Open Live Usage & Reasoning Trace
                </Text>
              </Pressable>
            )}

            <Pressable
              onPress={() => {
                onClose();
                onOpenServerSettings();
              }}
              style={[styles.actionRowBtn, styles.primaryActionBtn]}>
              <Server size={15} color={Colors.bgBase} />
              <Text style={styles.primaryActionText}>
                Server Connection & Pairing
              </Text>
            </Pressable>
          </View>
        </GlassCard>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: Colors.bgOverlay,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    padding: 18,
    gap: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  avatarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
    minWidth: 0,
  },
  avatarLarge: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(45, 212, 191, 0.14)',
    borderWidth: 1,
    borderColor: Colors.borderActive,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.textPrimary,
    letterSpacing: 0.6,
  },
  role: {
    fontSize: 12,
    color: Colors.textSecondary,
  },
  closeBtn: {
    padding: 4,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  urlText: {
    flex: 1,
    minWidth: 0,
    fontSize: 11.5,
    color: Colors.textMuted,
    fontFamily: Typography.monoFamily,
  },
  infoBox: {
    backgroundColor: Colors.bgInput,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    padding: 12,
    gap: 8,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  infoLabel: {
    fontSize: 12,
    color: Colors.textMuted,
    fontWeight: '600',
  },
  infoVal: {
    flex: 1,
    minWidth: 0,
    fontSize: 12,
    color: Colors.textPrimary,
    fontWeight: '500',
  },
  actionsCol: {
    gap: 8,
  },
  actionRowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: Radii.md,
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  actionRowText: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
  primaryActionBtn: {
    backgroundColor: Colors.teal,
    borderColor: Colors.teal,
    justifyContent: 'center',
  },
  primaryActionText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.bgBase,
  },
});

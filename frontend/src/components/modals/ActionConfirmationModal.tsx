import React, {useState} from 'react';
import {Modal, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {ShieldAlert, Check, X} from 'lucide-react-native';
import {Colors, Radii, Typography} from '../../theme/tokens';
import {PendingActionItem} from '../../types';
import {api} from '../../api/client';

interface ActionConfirmationModalProps {
  action: PendingActionItem | null;
  onResolved: (resultText?: string) => void;
  onDismiss: () => void;
}

export const ActionConfirmationModal: React.FC<ActionConfirmationModalProps> = ({
  action,
  onResolved,
  onDismiss,
}) => {
  const [busy, setBusy] = useState(false);

  if (!action) return null;

  const handleDecision = async (approved: boolean) => {
    setBusy(true);
    try {
      const res = approved
        ? await api.authorizeAction(action.action_id)
        : await api.denyAction(action.action_id);
      onResolved(res?.summary || res?.message);
    } catch (e: any) {
      onResolved(e?.message || 'Action resolution failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={Boolean(action)} transparent animationType="fade">
      <View style={styles.overlay}>
        <View style={styles.dialog}>
          <View style={styles.header}>
            <View style={styles.iconBox}>
              <ShieldAlert size={20} color={Colors.red} />
            </View>
            <View style={styles.headerText}>
              <Text style={styles.title}>Security Authorization Required</Text>
              <Text style={styles.tier}>RISK TIER: {action.risk_tier}</Text>
            </View>
          </View>

          <Text style={styles.toolName}>Tool: {action.tool_name}</Text>
          <Text style={styles.desc}>{action.description}</Text>

          <ScrollView style={styles.paramsBox}>
            <Text style={styles.paramsText}>
              {JSON.stringify(action.parameters, null, 2)}
            </Text>
          </ScrollView>

          <View style={styles.btnRow}>
            <Pressable
              disabled={busy}
              onPress={() => {
                handleDecision(false);
                onDismiss();
              }}
              style={[styles.btn, styles.denyBtn]}>
              <X size={15} color={Colors.red} />
              <Text style={styles.denyText}>Deny</Text>
            </Pressable>

            <Pressable
              disabled={busy}
              onPress={() => handleDecision(true)}
              style={[styles.btn, styles.allowBtn]}>
              <Check size={15} color={Colors.bgBase} />
              <Text style={styles.allowText}>
                {busy ? 'Executing...' : 'Authorize & Run'}
              </Text>
            </Pressable>
          </View>
        </View>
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
  dialog: {
    width: '100%',
    maxWidth: 460,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderDanger,
    borderRadius: Radii.lg,
    padding: 18,
    gap: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: Radii.md,
    backgroundColor: Colors.redDim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerText: {
    flex: 1,
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  tier: {
    fontSize: 10.5,
    fontWeight: '700',
    color: Colors.red,
    letterSpacing: 0.8,
  },
  toolName: {
    fontSize: 13,
    fontWeight: '600',
    color: Colors.teal,
    fontFamily: Typography.monoFamily,
  },
  desc: {
    fontSize: 13,
    color: Colors.textSecondary,
    lineHeight: 19,
  },
  paramsBox: {
    maxHeight: 140,
    backgroundColor: Colors.bgInput,
    borderRadius: Radii.sm,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    padding: 10,
  },
  paramsText: {
    fontSize: 11.5,
    color: Colors.textSecondary,
    fontFamily: Typography.monoFamily,
  },
  btnRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 4,
  },
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: Radii.md,
  },
  denyBtn: {
    backgroundColor: Colors.redDim,
    borderWidth: 1,
    borderColor: Colors.borderDanger,
  },
  denyText: {
    color: Colors.red,
    fontWeight: '600',
    fontSize: 13,
  },
  allowBtn: {
    backgroundColor: Colors.teal,
  },
  allowText: {
    color: Colors.bgBase,
    fontWeight: '700',
    fontSize: 13,
  },
});

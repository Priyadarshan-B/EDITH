import React, {useEffect, useState} from 'react';
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {CheckCircle2, Server, Wifi, X} from 'lucide-react-native';
import {Colors, Radii} from '../../theme/tokens';
import {
  getApiBase,
  getAuthToken,
  getDefaultApiBase,
  setApiBase,
  setAuthToken,
} from '../../api/config';
import {api} from '../../api/client';
import {wsClient} from '../../api/ws';

interface ServerConnectionModalProps {
  visible: boolean;
  onClose: () => void;
  onSaved: () => void;
}

export const ServerConnectionModal: React.FC<ServerConnectionModalProps> = ({
  visible,
  onClose,
  onSaved,
}) => {
  const [url, setUrl] = useState(getApiBase());
  const [token, setToken] = useState(getAuthToken() || '');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testOk, setTestOk] = useState(false);

  useEffect(() => {
    if (visible) {
      setUrl(getApiBase());
      setToken(getAuthToken() || '');
      setStatusMsg(null);
      setTestOk(false);
    }
  }, [visible]);

  const handleTest = async () => {
    setTesting(true);
    setStatusMsg(null);
    setApiBase(url);
    setAuthToken(token || null);
    try {
      const health = await api.checkHealth();
      setTestOk(true);
      setStatusMsg(
        `Connected to ${health.name} v${health.version} (${health.models.active_model || health.models.routing_model})`,
      );
    } catch (err: any) {
      setTestOk(false);
      setStatusMsg(err?.message || 'Unable to reach backend server');
    } finally {
      setTesting(false);
    }
  };

  const handleSave = () => {
    setApiBase(url);
    setAuthToken(token || null);
    wsClient.refreshUrl();
    onSaved();
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="fade">
      <View style={styles.overlay}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={styles.titleRow}>
              <Server size={17} color={Colors.teal} />
              <Text style={styles.title}>Backend Server Pairing</Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <X size={16} color={Colors.textSecondary} />
            </Pressable>
          </View>

          <Text style={styles.hint}>
            {Platform.OS === 'windows'
              ? 'Desktop connects to local Python core (127.0.0.1:18425) by default.'
              : 'Enter your PC LAN URL shown by run_edith.ps1 (e.g. http://192.168.1.15:18425).'}
          </Text>

          <View style={styles.field}>
            <Text style={styles.label}>SERVER URL</Text>
            <TextInput
              value={url}
              onChangeText={setUrl}
              placeholder={getDefaultApiBase()}
              placeholderTextColor={Colors.textDim}
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.input}
            />
          </View>

          <View style={styles.field}>
            <Text style={styles.label}>BEARER TOKEN (OPTIONAL)</Text>
            <TextInput
              value={token}
              onChangeText={setToken}
              placeholder="EDITH_AUTH_TOKEN if configured"
              placeholderTextColor={Colors.textDim}
              secureTextEntry
              autoCapitalize="none"
              style={styles.input}
            />
          </View>

          {statusMsg && (
            <View
              style={[
                styles.statusBox,
                {borderColor: testOk ? Colors.borderActive : Colors.borderDanger},
              ]}>
              {testOk && <CheckCircle2 size={14} color={Colors.teal} />}
              <Text
                style={[
                  styles.statusText,
                  {color: testOk ? Colors.teal : Colors.red},
                ]}>
                {statusMsg}
              </Text>
            </View>
          )}

          <View style={styles.actions}>
            <Pressable
              onPress={() => setUrl(getDefaultApiBase())}
              style={styles.ghostBtn}>
              <Text style={styles.ghostText}>Reset Default</Text>
            </Pressable>

            <View style={styles.rightBtns}>
              <Pressable
                onPress={handleTest}
                disabled={testing}
                style={styles.testBtn}>
                <Wifi size={14} color={Colors.teal} />
                <Text style={styles.testText}>
                  {testing ? 'Testing...' : 'Test'}
                </Text>
              </Pressable>

              <Pressable onPress={handleSave} style={styles.saveBtn}>
                <Text style={styles.saveText}>Save & Connect</Text>
              </Pressable>
            </View>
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
  sheet: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: Colors.bgCard,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    padding: 18,
    gap: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 15,
    fontWeight: '700',
    color: Colors.textPrimary,
  },
  closeBtn: {
    padding: 4,
  },
  hint: {
    fontSize: 12,
    color: Colors.textSecondary,
    lineHeight: 17,
  },
  field: {
    gap: 6,
  },
  label: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.8,
    color: Colors.textMuted,
  },
  input: {
    backgroundColor: Colors.bgInput,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    borderRadius: Radii.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: Colors.textPrimary,
    fontSize: 13,
  },
  statusBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 10,
    borderRadius: Radii.sm,
    borderWidth: 1,
    backgroundColor: Colors.bgInput,
  },
  statusText: {
    flex: 1,
    fontSize: 12,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  rightBtns: {
    flexDirection: 'row',
    gap: 8,
  },
  ghostBtn: {
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  ghostText: {
    fontSize: 12,
    color: Colors.textMuted,
  },
  testBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: Colors.borderActive,
    backgroundColor: Colors.tealGlow,
  },
  testText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: Colors.teal,
  },
  saveBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: Radii.md,
    backgroundColor: Colors.teal,
  },
  saveText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: Colors.bgBase,
  },
});

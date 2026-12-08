import React, {useEffect, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {Server, Terminal} from 'lucide-react-native';
import {Colors, Radii, Typography} from '../../theme/tokens';
import {ParticleOrb} from '../ui/ParticleOrb';
import {api} from '../../api/client';

interface BootLoaderProps {
  backendReady: boolean;
  onComplete: () => void;
  onOpenServerSettings: () => void;
}

export const BootLoader: React.FC<BootLoaderProps> = ({
  backendReady,
  onComplete,
  onOpenServerSettings,
}) => {
  const [logs, setLogs] = useState<string[]>([
    'Initializing EDITH React Native Core...',
    'Connecting to neural orchestrator & SQLite WAL engine...',
  ]);

  useEffect(() => {
    let active = true;
    const poll = async () => {
      try {
        const res = await api.getBootLogs(8);
        if (active && res.logs?.length) {
          setLogs(res.logs);
        }
      } catch {}
    };
    poll();
    const t = setInterval(poll, 900);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, []);

  useEffect(() => {
    if (backendReady) {
      const timer = setTimeout(onComplete, 550);
      return () => clearTimeout(timer);
    }
  }, [backendReady, onComplete]);

  return (
    <View style={styles.root}>
      <ParticleOrb size={160} variant="active" />
      <Text style={styles.title}>E.D.I.T.H.</Text>
      <Text style={styles.subtitle}>
        {backendReady
          ? 'Core online — launching dashboard...'
          : 'Awaiting neural core handshake...'}
      </Text>

      <View style={styles.logBox}>
        <View style={styles.logHeader}>
          <Terminal size={12} color={Colors.teal} />
          <Text style={styles.logTitle}>BOOT STREAM</Text>
        </View>
        <ScrollView style={styles.logScroll}>
          {logs.map((ln, idx) => (
            <Text key={idx} style={styles.logLine}>
              {ln}
            </Text>
          ))}
        </ScrollView>
      </View>

      <View style={styles.btnRow}>
        <Pressable onPress={onOpenServerSettings} style={styles.secondaryBtn}>
          <Server size={14} color={Colors.teal} />
          <Text style={styles.secondaryText}>Configure Server IP</Text>
        </Pressable>
        <Pressable onPress={onComplete} style={styles.skipBtn}>
          <Text style={styles.skipText}>Enter Offline UI</Text>
        </Pressable>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: Colors.bgBase,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 14,
  },
  title: {
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: 6,
    color: Colors.textPrimary,
  },
  subtitle: {
    fontSize: 13,
    color: Colors.teal,
  },
  logBox: {
    width: '100%',
    maxWidth: 520,
    maxHeight: 150,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    borderRadius: Radii.md,
    padding: 12,
    marginTop: 6,
  },
  logHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  logTitle: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1,
    color: Colors.textMuted,
  },
  logScroll: {
    maxHeight: 100,
  },
  logLine: {
    fontSize: 11,
    color: Colors.textSecondary,
    fontFamily: Typography.monoFamily,
    lineHeight: 16,
  },
  btnRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 8,
  },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: Radii.md,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderActive,
  },
  secondaryText: {
    fontSize: 12.5,
    color: Colors.teal,
    fontWeight: '600',
  },
  skipBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  skipText: {
    fontSize: 12.5,
    color: Colors.textSecondary,
  },
});

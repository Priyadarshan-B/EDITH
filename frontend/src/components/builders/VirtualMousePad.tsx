import React, {useMemo, useRef} from 'react';
import {
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {useMutation, useQuery, useQueryClient} from '@tanstack/react-query';
import {ArrowDown, ArrowUp, Hand, MousePointer2, Power} from 'lucide-react-native';
import {Colors, Radii, Typography} from '../../theme/tokens';
import {api} from '../../api/client';
import {wsClient} from '../../api/ws';
import {queryKeys} from '../../api/queryClient';
import {GlassCard} from '../ui/GlassCard';
import {StatusBadge} from '../ui/StatusBadge';

export const VirtualMousePad: React.FC = () => {
  const qc = useQueryClient();
  const lastTouch = useRef({x: 0, y: 0});
  const lastSentAt = useRef(0);

  const {data: status} = useQuery({
    queryKey: queryKeys.virtualMouse,
    queryFn: () => api.getVirtualMouseStatus(),
    refetchInterval: 4000,
  });

  const toggleMutation = useMutation({
    mutationFn: (enabled: boolean) => api.toggleVirtualMouse(enabled),
    onSuccess: next => qc.setQueryData(queryKeys.virtualMouse, next),
  });

  const dispatchGesture = (payload: Record<string, any>) => {
    wsClient.send('VIRTUAL_MOUSE_EVENT', payload);
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: evt => {
          lastTouch.current = {
            x: evt.nativeEvent.locationX,
            y: evt.nativeEvent.locationY,
          };
        },
        onPanResponderMove: evt => {
          const now = Date.now();
          if (now - lastSentAt.current < 22) return;
          lastSentAt.current = now;
          const dx = (evt.nativeEvent.locationX - lastTouch.current.x) * 2.2;
          const dy = (evt.nativeEvent.locationY - lastTouch.current.y) * 2.2;
          lastTouch.current = {
            x: evt.nativeEvent.locationX,
            y: evt.nativeEvent.locationY,
          };
          if (Math.abs(dx) > 0.4 || Math.abs(dy) > 0.4) {
            dispatchGesture({action: 'move_delta', dx, dy, gesture: 'trackpad'});
          }
        },
      }),
    [],
  );

  const enabled = Boolean(status?.enabled);

  return (
    <View style={styles.root}>
      <GlassCard variant={enabled ? 'featured' : 'default'} style={styles.card}>
        <View style={styles.header}>
          <View style={styles.titleRow}>
            <MousePointer2 size={16} color={Colors.teal} />
            <Text style={Typography.h2}>Virtual Mouse & Remote Trackpad</Text>
          </View>
          <StatusBadge status={enabled ? 'RUNNING' : 'IDLED'} />
        </View>

        <Text style={styles.sub}>
          Engine: {status?.engine || 'python-cv-win32'} • Gesture: {status?.gesture || 'idle'}
        </Text>

        {status?.last_error ? (
          <Text style={styles.errText}>{status.last_error}</Text>
        ) : null}

        <Pressable
          onPress={() => toggleMutation.mutate(!enabled)}
          style={[styles.powerBtn, enabled && styles.powerBtnActive]}>
          <Power size={15} color={enabled ? Colors.bgBase : Colors.teal} />
          <Text style={[styles.powerText, enabled && {color: Colors.bgBase}]}>
            {enabled ? 'Disable Virtual Mouse' : 'Enable Camera & Remote Mouse'}
          </Text>
        </Pressable>

        {/* Remote Touch Trackpad Surface */}
        <View
          {...panResponder.panHandlers}
          style={[styles.trackpad, !enabled && styles.trackpadDisabled]}>
          <Hand size={24} color={enabled ? Colors.teal : Colors.textMuted} />
          <Text style={styles.trackpadTitle}>
            {enabled
              ? 'Drag here to move Windows cursor'
              : 'Enable Virtual Mouse above to activate remote trackpad'}
          </Text>
        </View>

        <View style={styles.btnGrid}>
          <Pressable
            disabled={!enabled}
            onPress={() => dispatchGesture({action: 'left_click', gesture: 'click'})}
            style={styles.padActionBtn}>
            <Text style={styles.padActionText}>Left Click</Text>
          </Pressable>
          <Pressable
            disabled={!enabled}
            onPress={() => dispatchGesture({action: 'right_click', gesture: 'right_click'})}
            style={styles.padActionBtn}>
            <Text style={styles.padActionText}>Right Click</Text>
          </Pressable>
          <Pressable
            disabled={!enabled}
            onPress={() => dispatchGesture({action: 'scroll', dy: 120, gesture: 'scroll_up'})}
            style={styles.padActionBtn}>
            <ArrowUp size={14} color={Colors.teal} />
          </Pressable>
          <Pressable
            disabled={!enabled}
            onPress={() => dispatchGesture({action: 'scroll', dy: -120, gesture: 'scroll_down'})}
            style={styles.padActionBtn}>
            <ArrowDown size={14} color={Colors.teal} />
          </Pressable>
        </View>
      </GlassCard>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    gap: 12,
  },
  card: {
    padding: 16,
    gap: 12,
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
  sub: {
    fontSize: 12,
    color: Colors.textSecondary,
  },
  errText: {
    fontSize: 12,
    color: Colors.amber,
  },
  powerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 11,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: Colors.borderActive,
    backgroundColor: Colors.tealGlow,
  },
  powerBtnActive: {
    backgroundColor: Colors.teal,
  },
  powerText: {
    fontSize: 13,
    fontWeight: '700',
    color: Colors.teal,
  },
  trackpad: {
    height: 190,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: Colors.borderActive,
    backgroundColor: Colors.bgInput,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 16,
  },
  trackpadDisabled: {
    borderColor: Colors.borderSubtle,
    opacity: 0.65,
  },
  trackpadTitle: {
    fontSize: 12,
    color: Colors.textSecondary,
    textAlign: 'center',
  },
  btnGrid: {
    flexDirection: 'row',
    gap: 8,
  },
  padActionBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: Radii.sm,
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  padActionText: {
    fontSize: 12,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
});

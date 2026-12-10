import React, {useCallback, useMemo, useRef} from 'react';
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
import {useSystemStore} from '../../stores/systemStore';
import {GlassCard} from '../ui/GlassCard';
import {StatusBadge} from '../ui/StatusBadge';

interface VirtualMousePadProps {
  onTrackpadTouchChange?: (touching: boolean) => void;
}

export const VirtualMousePad: React.FC<VirtualMousePadProps> = ({
  onTrackpadTouchChange,
}) => {
  const qc = useQueryClient();
  const {isConnected} = useSystemStore();
  const lastTouch = useRef({x: 0, y: 0});
  const startTouch = useRef({x: 0, y: 0, time: 0});
  const lastSentAt = useRef(0);
  const enabledRef = useRef(false);

  const {data: status} = useQuery({
    queryKey: queryKeys.virtualMouse,
    queryFn: () => api.getVirtualMouseStatus(),
    enabled: isConnected,
    refetchInterval: 4000,
  });

  const enabled = Boolean(status?.enabled);
  enabledRef.current = enabled;

  const toggleMutation = useMutation({
    mutationFn: (nextEnabled: boolean) => api.toggleVirtualMouse(nextEnabled),
    onSuccess: next => qc.setQueryData(queryKeys.virtualMouse, next),
  });

  const configMutation = useMutation({
    mutationFn: (sensitivity: number) =>
      api.configureVirtualMouse({sensitivity}),
    onSuccess: next => qc.setQueryData(queryKeys.virtualMouse, next),
  });

  const dispatchGesture = useCallback((payload: Record<string, any>) => {
    const sentViaWs = wsClient.send('VIRTUAL_MOUSE_EVENT', payload);
    if (!sentViaWs) {
      api.sendVirtualMouseEvent(payload).catch(() => {});
    }
  }, []);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => enabledRef.current,
        onStartShouldSetPanResponderCapture: () => enabledRef.current,
        onMoveShouldSetPanResponder: () => enabledRef.current,
        onMoveShouldSetPanResponderCapture: () => enabledRef.current,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: evt => {
          onTrackpadTouchChange?.(true);
          const x = evt.nativeEvent.locationX;
          const y = evt.nativeEvent.locationY;
          lastTouch.current = {x, y};
          startTouch.current = {x, y, time: Date.now()};
        },
        onPanResponderMove: evt => {
          const now = Date.now();
          if (now - lastSentAt.current < 18) return;
          lastSentAt.current = now;
          const x = evt.nativeEvent.locationX;
          const y = evt.nativeEvent.locationY;
          const dx = (x - lastTouch.current.x) * 2.4;
          const dy = (y - lastTouch.current.y) * 2.4;
          lastTouch.current = {x, y};
          if (Math.abs(dx) > 0.3 || Math.abs(dy) > 0.3) {
            dispatchGesture({action: 'move_delta', dx, dy, gesture: 'trackpad'});
          }
        },
        onPanResponderRelease: evt => {
          onTrackpadTouchChange?.(false);
          const dt = Date.now() - startTouch.current.time;
          const dist = Math.hypot(
            evt.nativeEvent.locationX - startTouch.current.x,
            evt.nativeEvent.locationY - startTouch.current.y,
          );
          if (dt < 220 && dist < 8) {
            dispatchGesture({action: 'left_click', gesture: 'tap_click'});
          }
        },
        onPanResponderTerminate: () => {
          onTrackpadTouchChange?.(false);
        },
      }),
    [dispatchGesture, onTrackpadTouchChange],
  );

  return (
    <View style={styles.root}>
      <GlassCard variant={enabled ? 'featured' : 'default'} style={styles.card}>
        <View style={styles.header}>
          <View style={styles.titleRow}>
            <MousePointer2 size={16} color={Colors.teal} />
            <Text style={[Typography.h2, {flexShrink: 1}]}>
              Virtual Mouse & Trackpad
            </Text>
          </View>
          <StatusBadge status={enabled ? 'RUNNING' : 'IDLED'} />
        </View>

        <Text style={styles.sub}>
          Engine: {status?.engine || 'remote-trackpad-win32'} • Gesture:{' '}
          {status?.gesture || 'idle'}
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

        {/* Sensitivity Selector */}
        <View style={styles.sensRow}>
          <Text style={styles.sensLabel}>Sensitivity:</Text>
          {[0.8, 1.25, 1.8].map(val => {
            const active = Math.abs((status?.sensitivity ?? 1.25) - val) < 0.1;
            return (
              <Pressable
                key={val}
                onPress={() => configMutation.mutate(val)}
                style={[styles.sensChip, active && styles.sensChipActive]}>
                <Text style={[styles.sensChipText, active && {color: Colors.teal}]}>
                  {val}x
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Remote Touch Trackpad Surface */}
        <View
          {...panResponder.panHandlers}
          style={[styles.trackpad, !enabled && styles.trackpadDisabled]}>
          <Hand size={24} color={enabled ? Colors.teal : Colors.textMuted} />
          <Text style={styles.trackpadTitle}>
            {enabled
              ? 'Slide to move Windows cursor • Tap to Left Click'
              : 'Enable Virtual Mouse above to activate camera & trackpad'}
          </Text>
        </View>

        <View style={styles.btnGrid}>
          <Pressable
            disabled={!enabled}
            onPress={() => dispatchGesture({action: 'left_click', gesture: 'click'})}
            style={[styles.padActionBtn, !enabled && {opacity: 0.45}]}>
            <Text style={styles.padActionText}>Left</Text>
          </Pressable>
          <Pressable
            disabled={!enabled}
            onPress={() => dispatchGesture({action: 'double_click', gesture: 'dbl_click'})}
            style={[styles.padActionBtn, !enabled && {opacity: 0.45}]}>
            <Text style={styles.padActionText}>2x Click</Text>
          </Pressable>
          <Pressable
            disabled={!enabled}
            onPress={() => dispatchGesture({action: 'right_click', gesture: 'right_click'})}
            style={[styles.padActionBtn, !enabled && {opacity: 0.45}]}>
            <Text style={styles.padActionText}>Right</Text>
          </Pressable>
          <Pressable
            disabled={!enabled}
            onPress={() => dispatchGesture({action: 'scroll', dy: 120, gesture: 'scroll_up'})}
            style={[styles.padActionBtn, !enabled && {opacity: 0.45}]}>
            <ArrowUp size={14} color={Colors.teal} />
          </Pressable>
          <Pressable
            disabled={!enabled}
            onPress={() => dispatchGesture({action: 'scroll', dy: -120, gesture: 'scroll_down'})}
            style={[styles.padActionBtn, !enabled && {opacity: 0.45}]}>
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
    gap: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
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
  sensRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sensLabel: {
    fontSize: 11.5,
    color: Colors.textMuted,
    fontWeight: '600',
  },
  sensChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radii.sm,
    backgroundColor: Colors.bgElevated,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  sensChipActive: {
    borderColor: Colors.borderActive,
    backgroundColor: Colors.tealGlow,
  },
  sensChipText: {
    fontSize: 11.5,
    color: Colors.textSecondary,
    fontWeight: '600',
  },
  trackpad: {
    height: 200,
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
    gap: 6,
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
    fontSize: 11.5,
    fontWeight: '600',
    color: Colors.textPrimary,
  },
});

import React from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {Cloud, Cpu, HardDrive, Mic, MicOff, Plus, ServerOff, Sparkles} from 'lucide-react-native';
import {Colors, Layout, Radii} from '../../theme/tokens';
import {NavSection} from '../../types';
import {useResponsiveLayout} from '../../theme/styles';
import {NAV_ITEMS, sectionLabel} from '../../navigation';
import {useSystemStore} from '../../stores/systemStore';
import {useVoiceStore} from '../../stores/voiceStore';
import {wsClient} from '../../api/ws';

interface TopNavBarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  onNewChat: () => void;
  onOpenServerSettings: () => void;
  onOpenProfile: () => void;
  isConnected: boolean;
  operatorName: string;
}

/** Compact live status of the AI engines: server reachability + offline/online routing. */
const EngineStatusPill: React.FC<{compact: boolean; onPress: () => void; isConnected: boolean}> = ({
  compact,
  onPress,
  isConnected,
}) => {
  const routingMode = useSystemStore(s => s.routingMode);
  const internet = useSystemStore(s => s.internet);
  const localEngine = useSystemStore(s => s.localEngine);

  let Icon = Sparkles;
  let color: string = Colors.teal;
  let label = 'Auto';
  if (!isConnected) {
    Icon = ServerOff;
    color = Colors.red;
    label = 'Server offline';
  } else if (routingMode === 'offline' || (!internet && localEngine)) {
    Icon = HardDrive;
    color = Colors.teal;
    label = routingMode === 'offline' ? 'Offline mode' : 'Local only';
  } else if (routingMode === 'online' || !localEngine) {
    Icon = Cloud;
    color = Colors.sky;
    label = routingMode === 'online' ? 'Online mode' : 'Cloud only';
  } else {
    label = 'Auto routing';
  }

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Engine status: ${label}. Open server settings`}
      style={[styles.statusPill, {borderColor: color + '66'}]}>
      <Icon size={14} color={color} />
      {!compact && (
        <Text numberOfLines={1} style={[styles.statusText, {color}]}>
          {label}
        </Text>
      )}
      <View style={[styles.statusDot, {backgroundColor: isConnected ? Colors.lime : Colors.red}]} />
    </Pressable>
  );
};

export const TopNavBar: React.FC<TopNavBarProps> = ({
  activeSection,
  onSelectSection,
  onNewChat,
  onOpenServerSettings,
  onOpenProfile,
  isConnected,
  operatorName,
}) => {
  const {isMobile, isDesktop} = useResponsiveLayout();
  const wakeWordEnabled = useVoiceStore(s => s.wakeWordEnabled);
  const setWakeWordEnabled = useVoiceStore(s => s.setWakeWordEnabled);

  const toggleGlobalMic = () => {
    const next = !wakeWordEnabled;
    setWakeWordEnabled(next);
    wsClient.send('SET_WAKE_WORD_ENABLED', {enabled: next});
  };

  return (
    <View style={styles.bar}>
      {/* Brand */}
      <View style={styles.brandRow}>
        <View style={styles.logoBadge}>
          <Cpu size={15} color={Colors.teal} />
        </View>
        <View>
          <Text style={styles.brandTitle}>EDITH</Text>
          {isMobile && (
            <Text numberOfLines={1} style={styles.mobileSectionSub}>
              {sectionLabel(activeSection)}
            </Text>
          )}
        </View>
      </View>

      {/* Section tabs (tablet & desktop; phones use the bottom bar) */}
      {!isMobile && (
        <ScrollView
          horizontal
          style={styles.tabsScroll}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabsRow}>
          {NAV_ITEMS.map(item => {
            const active = item.key === activeSection;
            const Icon = item.icon;
            return (
              <Pressable
                key={item.key}
                accessibilityRole="tab"
                accessibilityState={{selected: active}}
                onPress={() => onSelectSection(item.key)}
                style={styles.tabBtn}>
                <Icon size={14} color={active ? Colors.teal : Colors.textMuted} />
                <Text style={[styles.tabText, active && styles.tabTextActive]}>
                  {item.label}
                </Text>
                {active && <View style={styles.tabIndicator} />}
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {/* Actions */}
      <View style={styles.actionsRow}>
        <Pressable
          onPress={toggleGlobalMic}
          accessibilityRole="button"
          accessibilityLabel={wakeWordEnabled ? 'Turn always-on mic off' : 'Turn always-on mic on'}
          style={[
            styles.statusPill,
            {
              borderColor: wakeWordEnabled ? Colors.teal + '88' : Colors.borderSubtle,
              backgroundColor: wakeWordEnabled ? Colors.tealGlow : Colors.bgCard,
            },
          ]}>
          {wakeWordEnabled ? (
            <Mic size={14} color={Colors.teal} />
          ) : (
            <MicOff size={14} color={Colors.textMuted} />
          )}
          {!isMobile && (
            <Text
              numberOfLines={1}
              style={[
                styles.statusText,
                {color: wakeWordEnabled ? Colors.teal : Colors.textMuted},
              ]}>
              {wakeWordEnabled ? 'Mic ON' : 'Mic OFF'}
            </Text>
          )}
        </Pressable>

        <EngineStatusPill
          compact={!isDesktop}
          onPress={onOpenServerSettings}
          isConnected={isConnected}
        />

        <Pressable
          onPress={onNewChat}
          accessibilityRole="button"
          accessibilityLabel="New chat"
          style={styles.createBtn}>
          <Plus size={15} color={Colors.textOnAccent} />
          {isDesktop && <Text style={styles.createText}>New chat</Text>}
        </Pressable>

        <Pressable
          onPress={onOpenProfile}
          accessibilityRole="button"
          accessibilityLabel="Profile"
          style={styles.avatar}>
          <Text style={styles.avatarText}>{(operatorName || 'B').slice(0, 2)}</Text>
        </Pressable>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  bar: {
    height: Layout.topBarHeight,
    paddingHorizontal: 14,
    backgroundColor: Colors.bgBase,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    flexShrink: 0,
  },
  logoBadge: {
    width: 32,
    height: 32,
    borderRadius: Radii.md,
    backgroundColor: Colors.tealGlow,
    borderWidth: 1,
    borderColor: Colors.borderActive,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: {
    fontSize: 15.5,
    fontWeight: '800',
    color: Colors.textPrimary,
    letterSpacing: 1.5,
    lineHeight: 18,
  },
  mobileSectionSub: {
    fontSize: 11,
    fontWeight: '600',
    color: Colors.teal,
    lineHeight: 14,
  },
  tabsScroll: {
    flexGrow: 1,
    flexShrink: 1,
  },
  tabsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
  },
  tabBtn: {
    flexDirection: 'row',
    gap: 7,
    paddingHorizontal: 12,
    height: Layout.topBarHeight,
    justifyContent: 'center',
    alignItems: 'center',
  },
  tabText: {
    fontSize: 13,
    fontWeight: '500',
    color: Colors.textMuted,
  },
  tabTextActive: {
    color: Colors.textPrimary,
    fontWeight: '600',
  },
  tabIndicator: {
    position: 'absolute',
    bottom: 0,
    left: 10,
    right: 10,
    height: 2,
    borderRadius: 2,
    backgroundColor: Colors.teal,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 34,
    paddingHorizontal: 10,
    borderRadius: Radii.full,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '600',
    maxWidth: 120,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  createBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minWidth: 34,
    paddingHorizontal: 10,
    height: 34,
    borderRadius: Radii.md,
    backgroundColor: Colors.teal,
  },
  createText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: Colors.textOnAccent,
  },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: Colors.tealGlow,
    borderWidth: 1,
    borderColor: Colors.borderActive,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: Colors.teal,
  },
});

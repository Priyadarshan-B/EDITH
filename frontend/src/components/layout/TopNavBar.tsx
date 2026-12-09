import React from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {Cpu, Plus, Server} from 'lucide-react-native';
import {Colors, Radii} from '../../theme/tokens';
import {NavSection} from '../../types';
import {useResponsiveLayout} from '../../theme/styles';

interface TopNavBarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  onNewChat: () => void;
  onOpenServerSettings: () => void;
  onOpenProfile: () => void;
  isConnected: boolean;
  operatorName: string;
}

const NAV_ITEMS: {key: NavSection; label: string}[] = [
  {key: 'dashboard', label: 'Dashboard'},
  {key: 'agents', label: 'Chat & Agents'},
  {key: 'builder', label: 'Builder'},
  {key: 'consumption', label: 'Consumption'},
];

export const TopNavBar: React.FC<TopNavBarProps> = ({
  activeSection,
  onSelectSection,
  onNewChat,
  onOpenServerSettings,
  onOpenProfile,
  isConnected,
  operatorName,
}) => {
  const {isMobile} = useResponsiveLayout();
  const activeLabel =
    NAV_ITEMS.find(n => n.key === activeSection)?.label || 'EDITH';

  return (
    <View style={styles.bar}>
      {/* Brand */}
      <View style={styles.brandRow}>
        <View style={styles.logoBadge}>
          <Cpu size={15} color={Colors.teal} />
        </View>
        <View>
          <Text style={styles.brandTitle}>EDITH</Text>
          {isMobile && <Text style={styles.mobileSectionSub}>{activeLabel}</Text>}
        </View>
      </View>

      {/* Center Navigation (Desktop & Tablet only; phones use BottomTabBar) */}
      {!isMobile && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabsRow}>
          {NAV_ITEMS.map(item => {
            const active = item.key === activeSection;
            return (
              <Pressable
                key={item.key}
                onPress={() => onSelectSection(item.key)}
                style={styles.tabBtn}>
                <Text style={[styles.tabText, active && styles.tabTextActive]}>
                  {item.label}
                </Text>
                {active && <View style={styles.tabIndicator} />}
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {/* Right Actions (3rd icon removed; profile avatar opens Profile Card) */}
      <View style={styles.actionsRow}>
        <Pressable onPress={onNewChat} style={styles.createBtn}>
          <Plus size={14} color={Colors.textPrimary} />
          {!isMobile && <Text style={styles.createText}>Create</Text>}
        </Pressable>

        <Pressable onPress={onOpenServerSettings} style={styles.iconBtn}>
          <Server size={14} color={isConnected ? Colors.teal : Colors.red} />
          <View
            style={[
              styles.connDot,
              {backgroundColor: isConnected ? Colors.teal : Colors.red},
            ]}
          />
        </Pressable>

        <Pressable onPress={onOpenProfile} style={styles.avatar}>
          <Text style={styles.avatarText}>
            {(operatorName || 'B').slice(0, 2)}
          </Text>
          <View
            style={[
              styles.avatarDot,
              {backgroundColor: isConnected ? Colors.teal : Colors.red},
            ]}
          />
        </Pressable>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  bar: {
    height: 54,
    paddingHorizontal: 14,
    backgroundColor: Colors.bgBase,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  logoBadge: {
    width: 30,
    height: 30,
    borderRadius: Radii.sm,
    backgroundColor: 'rgba(45, 212, 191, 0.12)',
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
    fontSize: 10.5,
    fontWeight: '600',
    color: Colors.teal,
    lineHeight: 13,
  },
  tabsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 6,
  },
  tabBtn: {
    paddingHorizontal: 12,
    height: 54,
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  tabText: {
    fontSize: 12.5,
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
  },
  createBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    height: 32,
    borderRadius: Radii.sm,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  createText: {
    fontSize: 12,
    fontWeight: '500',
    color: Colors.textPrimary,
  },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: Radii.sm,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  connDot: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(45, 212, 191, 0.16)',
    borderWidth: 1,
    borderColor: Colors.borderActive,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  avatarText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.teal,
  },
  avatarDot: {
    position: 'absolute',
    bottom: -1,
    right: -1,
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: Colors.bgBase,
  },
});

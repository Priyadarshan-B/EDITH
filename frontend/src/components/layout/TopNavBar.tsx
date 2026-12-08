import React from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {Cpu, PanelRight, Plus, Server} from 'lucide-react-native';
import {Colors, Radii} from '../../theme/tokens';
import {NavSection} from '../../types';
import {useResponsiveLayout} from '../../theme/styles';

interface TopNavBarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
  onNewChat: () => void;
  onOpenServerSettings: () => void;
  onToggleInspector?: () => void;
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
  onToggleInspector,
  isConnected,
  operatorName,
}) => {
  const {isMobile, showRightRailInline} = useResponsiveLayout();

  return (
    <View style={styles.bar}>
      {/* Brand */}
      <View style={styles.brandRow}>
        <View style={styles.logoBadge}>
          <Cpu size={15} color={Colors.teal} />
        </View>
        <Text style={styles.brandTitle}>edith</Text>
      </View>

      {/* Center Navigation */}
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

      {/* Right Actions */}
      <View style={styles.actionsRow}>
        <Pressable onPress={onNewChat} style={styles.createBtn}>
          <Plus size={14} color={Colors.textPrimary} />
          {!isMobile && <Text style={styles.createText}>Create</Text>}
        </Pressable>

        {!showRightRailInline && onToggleInspector && (
          <Pressable onPress={onToggleInspector} style={styles.iconBtn}>
            <PanelRight size={15} color={Colors.teal} />
          </Pressable>
        )}

        <Pressable onPress={onOpenServerSettings} style={styles.iconBtn}>
          <Server
            size={14}
            color={isConnected ? Colors.teal : Colors.red}
          />
          <View
            style={[
              styles.connDot,
              {backgroundColor: isConnected ? Colors.teal : Colors.red},
            ]}
          />
        </Pressable>

        <View style={styles.avatar}>
          <Text style={styles.avatarText}>
            {(operatorName || 'B').slice(0, 2)}
          </Text>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  bar: {
    height: 54,
    paddingHorizontal: 16,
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
    gap: 8,
  },
  logoBadge: {
    width: 28,
    height: 28,
    borderRadius: Radii.sm,
    backgroundColor: 'rgba(45, 212, 191, 0.12)',
    borderWidth: 1,
    borderColor: Colors.borderActive,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: Colors.textPrimary,
    letterSpacing: 0.4,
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
    shadowColor: Colors.cyan,
    shadowOpacity: 0.9,
    shadowRadius: 6,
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
    paddingVertical: 6,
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
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: 'rgba(45, 212, 191, 0.16)',
    borderWidth: 1,
    borderColor: Colors.borderActive,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    fontSize: 11,
    fontWeight: '700',
    color: Colors.teal,
  },
});

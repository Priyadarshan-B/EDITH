import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {Activity, Cpu, Hammer, MessageSquare} from 'lucide-react-native';
import {Colors, Radii} from '../../theme/tokens';
import {NavSection} from '../../types';

interface BottomTabBarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
}

const ITEMS: {key: NavSection; label: string; icon: any}[] = [
  {key: 'dashboard', label: 'Dashboard', icon: Activity},
  {key: 'agents', label: 'Chat', icon: MessageSquare},
  {key: 'builder', label: 'Builder', icon: Hammer},
  {key: 'consumption', label: 'Console', icon: Cpu},
];

export const BottomTabBar: React.FC<BottomTabBarProps> = ({
  activeSection,
  onSelectSection,
}) => {
  const insets = useSafeAreaInsets();

  return (
    <View
      style={[
        styles.bar,
        {paddingBottom: Math.max(8, insets.bottom)},
      ]}>
      {ITEMS.map(item => {
        const Icon = item.icon;
        const active = item.key === activeSection;
        return (
          <Pressable
            key={item.key}
            onPress={() => onSelectSection(item.key)}
            style={styles.tab}>
            <View style={[styles.iconWrap, active && styles.iconWrapActive]}>
              <Icon
                size={18}
                color={active ? Colors.teal : Colors.textMuted}
              />
            </View>
            <Text style={[styles.label, active && styles.labelActive]}>
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    backgroundColor: Colors.bgElevated,
    borderTopWidth: 1,
    borderTopColor: Colors.borderSubtle,
    paddingTop: 6,
    paddingHorizontal: 6,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 4,
  },
  iconWrap: {
    paddingHorizontal: 14,
    paddingVertical: 4,
    borderRadius: Radii.full,
  },
  iconWrapActive: {
    backgroundColor: 'rgba(45, 212, 191, 0.14)',
  },
  label: {
    fontSize: 10.5,
    fontWeight: '500',
    color: Colors.textMuted,
  },
  labelActive: {
    color: Colors.teal,
    fontWeight: '700',
  },
});

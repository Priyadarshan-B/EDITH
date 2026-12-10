import React, {useEffect, useState} from 'react';
import {Keyboard, Platform, Pressable, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {Colors} from '../../theme/tokens';
import {NavSection} from '../../types';
import {NAV_ITEMS} from '../../navigation';

interface BottomTabBarProps {
  activeSection: NavSection;
  onSelectSection: (section: NavSection) => void;
}

export const BottomTabBar: React.FC<BottomTabBarProps> = ({
  activeSection,
  onSelectSection,
}) => {
  const insets = useSafeAreaInsets();
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  // On phones the tab bar would ride up on top of the keyboard and squeeze the chat.
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  if (keyboardOpen) return null;

  return (
    <View style={[styles.bar, {paddingBottom: Math.max(8, insets.bottom)}]}>
      {NAV_ITEMS.map(item => {
        const Icon = item.icon;
        const active = item.key === activeSection;
        return (
          <Pressable
            key={item.key}
            accessibilityRole="tab"
            accessibilityState={{selected: active}}
            accessibilityLabel={item.label}
            onPress={() => onSelectSection(item.key)}
            style={styles.tab}>
            <View style={[styles.iconWrap, active && styles.iconWrapActive]}>
              <Icon size={18} color={active ? Colors.teal : Colors.textMuted} />
            </View>
            <Text
              numberOfLines={1}
              style={[styles.label, active && styles.labelActive]}>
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
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  iconWrap: {
    paddingHorizontal: 16,
    paddingVertical: 4,
    // Android (Fabric) drops the rounded corners when a background appears later,
    // so the pill always has one (transparent when inactive).
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: 'transparent',
  },
  iconWrapActive: {
    backgroundColor: Colors.tealGlow,
  },
  label: {
    fontSize: 11,
    fontWeight: '500',
    color: Colors.textMuted,
  },
  labelActive: {
    color: Colors.teal,
    fontWeight: '700',
  },
});

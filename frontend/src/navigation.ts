import {Activity, Cpu, Hammer, HeartPulse, MessageSquare} from 'lucide-react-native';
import {NavSection} from './types';

/** Single source of truth for section names, so every bar and header uses the same words. */
export const NAV_ITEMS: {key: NavSection; label: string; icon: any}[] = [
  {key: 'dashboard', label: 'Dashboard', icon: Activity},
  {key: 'life', label: 'Life', icon: HeartPulse},
  {key: 'agents', label: 'Chat', icon: MessageSquare},
  {key: 'builder', label: 'Automate', icon: Hammer},
  {key: 'consumption', label: 'System', icon: Cpu},
];

export const sectionLabel = (key: NavSection): string =>
  NAV_ITEMS.find(n => n.key === key)?.label || 'EDITH';

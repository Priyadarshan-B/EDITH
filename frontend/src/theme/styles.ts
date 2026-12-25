import {useWindowDimensions, Platform} from 'react-native';

export interface ResponsiveLayout {
  width: number;
  height: number;
  isDesktop: boolean;
  isTablet: boolean;
  isMobile: boolean;
  showRightRailInline: boolean;
}

export function useResponsiveLayout(): ResponsiveLayout {
  const {width, height} = useWindowDimensions();
  const isDesktop =
    width >= 1024 ||
    ((Platform.OS === 'windows' || Platform.OS === 'macos' || Platform.OS === 'web') && width >= 960);
  const isTablet = !isDesktop && width >= 720;
  const isMobile = width < 720;
  return {
    width,
    height,
    isDesktop,
    isTablet,
    isMobile,
    showRightRailInline: isDesktop,
  };
}

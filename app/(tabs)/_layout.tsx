import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import React from 'react';
import { Platform } from 'react-native';

import { HapticTab } from '@/components/HapticTab';
import TabBarBackground from '@/components/ui/TabBarBackground';
import { theme } from '@/constants/theme';
import { useT, type StrKey } from '@/lib/i18n';

const TABS: { name: string; title: StrKey; icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'] }[] = [
  { name: 'index', title: 'tabs.home', icon: 'home-variant' },
  { name: 'add-parking', title: 'tabs.checkin', icon: 'car-arrow-right' },
  { name: 'search', title: 'tabs.search', icon: 'magnify' },
  { name: 'settings', title: 'tabs.settings', icon: 'cog' },
];

export default function TabLayout() {
  const { t } = useT();
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: theme.colors.primary,
        headerShown: false,
        tabBarButton: HapticTab,
        tabBarBackground: TabBarBackground,
        tabBarStyle: Platform.select({ ios: { position: 'absolute' }, default: {} }),
      }}>
      {TABS.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: t(tab.title),
            tabBarIcon: ({ color }) => <MaterialCommunityIcons name={tab.icon} size={26} color={color} />,
          }}
        />
      ))}
    </Tabs>
  );
}

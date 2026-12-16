import { Redirect, Stack } from 'expo-router';

import { useAuth } from '@/lib/auth';
import { useT } from '@/lib/i18n';

export default function AdminLayout() {
  const { isAdmin } = useAuth();
  const { t } = useT();
  if (!isAdmin) return <Redirect href="/(tabs)" />;
  return (
    <Stack screenOptions={{ headerTintColor: '#0F766E' }}>
      <Stack.Screen name="users" options={{ title: t('admin.users') }} />
      <Stack.Screen name="locations" options={{ title: t('admin.locations') }} />
      <Stack.Screen name="prices" options={{ title: t('admin.prices') }} />
      <Stack.Screen name="reports" options={{ title: t('admin.reports') }} />
      <Stack.Screen name="bulk-sms" options={{ title: t('admin.bulkSms') }} />
    </Stack>
  );
}

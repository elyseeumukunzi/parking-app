import { Link, Stack } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';

import { useT } from '@/lib/i18n';

export default function NotFoundScreen() {
  const { t } = useT();
  return (
    <>
      <Stack.Screen options={{ title: t('notfound.heading') }} />
      <View style={styles.container}>
        <Text variant="titleLarge">{t('notfound.title')}</Text>
        <Link href="/" style={styles.link}>
          <Text variant="bodyLarge">{t('notfound.home')}</Text>
        </Link>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  link: { marginTop: 15, paddingVertical: 15 },
});

import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { Button, Card, Dialog, List, Portal, SegmentedButtons, Text, TextInput } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';

import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useT, type Lang } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import type { User } from '@/lib/types';

export default function SettingsScreen() {
  const { t, lang, setLang } = useT();
  const toast = useToast();
  const { user, isAdmin, logout, setUser } = useAuth();
  const inflight = useRef(false);
  const [name, setName] = useState(user?.name ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [askLogout, setAskLogout] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    if (inflight.current) return;
    inflight.current = true;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast.showError(e);
    } finally {
      inflight.current = false;
      setBusy(false);
    }
  };

  const saveProfile = () =>
    run(async () => {
      if (!name.trim()) throw new Error(t('settings.nameRequired'));
      setUser(await api<User>('update_profile', { name: name.trim(), phone: phone.trim() }));
      toast.show(t('settings.saved'), 'success');
    });

  const savePassword = () =>
    run(async () => {
      if (next.length < 6) throw new Error(t('settings.passwordShort'));
      if (next !== confirm) throw new Error(t('settings.passwordMismatch'));
      await api<User>('update_profile', { current_password: cur, new_password: next });
      setCur(''); setNext(''); setConfirm('');
      toast.show(t('settings.passwordChanged'), 'success');
    });

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text variant="headlineSmall" style={styles.title}>{t('tabs.settings')}</Text>

        <Card>
          <Card.Title title={t('settings.profile')} />
          <Card.Content style={styles.gap}>
            <TextInput mode="outlined" label={t('settings.name')} value={name} onChangeText={setName} />
            <TextInput mode="outlined" label={t('settings.phone')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
          </Card.Content>
          <Card.Actions>
            <Button mode="contained" onPress={saveProfile} disabled={busy}>{t('common.save')}</Button>
          </Card.Actions>
        </Card>

        <Card>
          <Card.Title title={t('settings.password')} />
          <Card.Content style={styles.gap}>
            <TextInput mode="outlined" secureTextEntry label={t('settings.currentPassword')} value={cur} onChangeText={setCur} />
            <TextInput mode="outlined" secureTextEntry label={t('settings.newPassword')} value={next} onChangeText={setNext} />
            <TextInput mode="outlined" secureTextEntry label={t('settings.confirmPassword')} value={confirm} onChangeText={setConfirm} />
          </Card.Content>
          <Card.Actions>
            <Button mode="contained" onPress={savePassword} disabled={busy || !cur || !next || !confirm}>
              {t('settings.changePassword')}
            </Button>
          </Card.Actions>
        </Card>

        <Text variant="titleSmall">{t('settings.language')}</Text>
        <SegmentedButtons
          value={lang}
          onValueChange={(v) => setLang(v as Lang)}
          buttons={[
            { value: 'rw', label: t('lang.rw') },
            { value: 'en', label: t('lang.en') },
          ]}
        />

        {isAdmin && (
          <List.Section title={t('settings.admin')}>
            <List.Item title={t('admin.users')} left={(p) => <List.Icon {...p} icon="account-multiple" />} onPress={() => router.push('/admin/users')} />
            <List.Item title={t('admin.locations')} left={(p) => <List.Icon {...p} icon="map-marker" />} onPress={() => router.push('/admin/locations')} />
            <List.Item title={t('admin.prices')} left={(p) => <List.Icon {...p} icon="cash" />} onPress={() => router.push('/admin/prices')} />
            <List.Item title={t('admin.reports')} left={(p) => <List.Icon {...p} icon="file-chart" />} onPress={() => router.push('/admin/reports')} />
            <List.Item title={t('admin.bulkSms')} left={(p) => <List.Icon {...p} icon="message-text" />} onPress={() => router.push('/admin/bulk-sms')} />
          </List.Section>
        )}

        <Button mode="outlined" icon="logout" textColor="#B91C1C" onPress={() => setAskLogout(true)}>
          {t('common.logout')}
        </Button>
      </ScrollView>

      <Portal>
        <Dialog visible={askLogout} onDismiss={() => setAskLogout(false)}>
          <Dialog.Title>{t('common.logout')}</Dialog.Title>
          <Dialog.Content><Text>{t('settings.logoutConfirm')}</Text></Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setAskLogout(false)}>{t('common.cancel')}</Button>
            <Button onPress={() => { setAskLogout(false); logout(); }}>{t('common.confirm')}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F8FAFC' },
  content: { padding: 16, paddingBottom: 32, gap: 12 },
  title: { fontWeight: '700' },
  gap: { gap: 8 },
});

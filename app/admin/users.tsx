import { useCallback, useRef, useState } from 'react';
import { FlatList, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Chip, Dialog, FAB, List, Portal, SegmentedButtons, Switch, Text, TextInput } from 'react-native-paper';
import { useFocusEffect } from 'expo-router';

import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useAuth } from '@/lib/auth';
import { useToast } from '@/lib/toast';
import type { Role, User } from '@/lib/types';

interface Form { id?: number; name: string; email: string; phone: string; role: Role; active: boolean; password: string }
const blank: Form = { name: '', email: '', phone: '', role: 'attendant', active: true, password: '' };

export default function UsersScreen() {
  const { t } = useT();
  const toast = useToast();
  const { user: me, setUser } = useAuth();
  const inflight = useRef(false);
  const [users, setUsers] = useState<User[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<User[]>('users_list').then(setUsers).catch(toast.showError);
  }, [toast]);
  useFocusEffect(load);

  const self = !!form?.id && form.id === me?.id;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));
  const valid = !!form && form.name.trim() !== '' && form.email.trim() !== '' && (form.id ? true : form.password.length >= 6) && (form.password === '' || form.password.length >= 6);

  const save = async () => {
    if (!form || inflight.current) return;
    inflight.current = true;
    setBusy(true);
    try {
      const res = await api<User>('user_save', {
        id: form.id,
        name: form.name.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        role: form.role,
        active: form.active,
        password: form.password || undefined,
      });
      if (res.id === me?.id) setUser(res);
      setForm(null);
      load();
    } catch (e) {
      toast.showError(e);
    } finally {
      inflight.current = false;
      setBusy(false);
    }
  };

  return (
    <View style={styles.screen}>
      <FlatList
        data={users}
        keyExtractor={(u) => String(u.id)}
        ListEmptyComponent={<Text style={styles.empty}>{t('admin.empty')}</Text>}
        contentContainerStyle={{ paddingBottom: 96 }}
        renderItem={({ item }) => (
          <List.Item
            title={item.name}
            description={item.email}
            onPress={() => setForm({ id: item.id, name: item.name, email: item.email, phone: item.phone ?? '', role: item.role, active: item.active, password: '' })}
            right={() => (
              <View style={styles.badges}>
                <Chip compact>{t(item.role === 'admin' ? 'admin.admin' : 'admin.attendant')}</Chip>
                <Chip compact>{t(item.active ? 'admin.active' : 'admin.inactive')}</Chip>
              </View>
            )}
          />
        )}
      />
      <FAB icon="plus" style={styles.fab} onPress={() => setForm(blank)} />
      <Portal>
        <Dialog visible={!!form} onDismiss={() => setForm(null)}>
          <Dialog.Title>{form?.id ? t('admin.userEdit') : t('admin.userNew')}</Dialog.Title>
          <Dialog.ScrollArea>
          <ScrollView contentContainerStyle={{ gap: 8, paddingVertical: 8 }} keyboardShouldPersistTaps="handled">
            <TextInput mode="outlined" label={t('admin.name')} value={form?.name ?? ''} onChangeText={(v) => set('name', v)} />
            <TextInput mode="outlined" label={t('admin.email')} value={form?.email ?? ''} onChangeText={(v) => set('email', v)} autoCapitalize="none" keyboardType="email-address" />
            <TextInput mode="outlined" label={t('admin.phone')} value={form?.phone ?? ''} onChangeText={(v) => set('phone', v)} keyboardType="phone-pad" />
            <SegmentedButtons
              value={form?.role ?? 'attendant'}
              onValueChange={(v) => set('role', v as Role)}
              buttons={[
                { value: 'attendant', label: t('admin.attendant'), disabled: self },
                { value: 'admin', label: t('admin.admin'), disabled: self },
              ]}
            />
            <View style={styles.switchRow}>
              <Text>{t('admin.active')}</Text>
              <Switch disabled={self} value={form?.active ?? true} onValueChange={(v) => set('active', v)} />
            </View>
            <TextInput
              mode="outlined"
              label={form?.id ? t('admin.passwordOptional') : t('admin.password')}
              value={form?.password ?? ''}
              onChangeText={(v) => set('password', v)}
              secureTextEntry
            />
          </ScrollView>
          </Dialog.ScrollArea>
          <Dialog.Actions>
            <Button onPress={() => setForm(null)}>{t('common.cancel')}</Button>
            <Button loading={busy} disabled={busy || !valid} onPress={save}>{t('common.save')}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F8FAFC' },
  empty: { textAlign: 'center', marginTop: 32 },
  fab: { position: 'absolute', right: 16, bottom: 16 },
  badges: { flexDirection: 'row', gap: 4, alignItems: 'center' },
  switchRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});

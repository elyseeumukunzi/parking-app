import { useCallback, useRef, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { Button, Dialog, FAB, List, Portal, Switch, Text, TextInput } from 'react-native-paper';
import { useFocusEffect } from 'expo-router';

import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import type { Location } from '@/lib/types';

export default function LocationsScreen() {
  const { t } = useT();
  const toast = useToast();
  const inflight = useRef(false);
  const [items, setItems] = useState<Location[]>([]);
  const [edit, setEdit] = useState<Partial<Location> | null>(null);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<Location[]>('locations', { include_inactive: true }).then(setItems).catch(toast.showError);
  }, [toast]);
  useFocusEffect(load);

  const open = (l: Partial<Location>) => {
    setEdit(l);
    setName(l.location ?? '');
    setDesc(l.description ?? '');
  };

  const save = async (body: { id?: number; location: string; description: string; status: number }) => {
    if (inflight.current) return;
    inflight.current = true;
    setBusy(true);
    try {
      await api<Location>('location_save', body);
      setEdit(null);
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
        data={items}
        keyExtractor={(l) => String(l.id)}
        ListEmptyComponent={<Text style={styles.empty}>{t('admin.empty')}</Text>}
        contentContainerStyle={{ paddingBottom: 96 }}
        renderItem={({ item }) => (
          <List.Item
            title={item.location}
            description={item.description ?? undefined}
            onPress={() => open(item)}
            right={() => (
              <Switch
                value={item.status === 1}
                onValueChange={(v) =>
                  save({ id: item.id, location: item.location, description: item.description ?? '', status: v ? 1 : 0 })
                }
              />
            )}
          />
        )}
      />
      <FAB icon="plus" style={styles.fab} onPress={() => open({})} />
      <Portal>
        <Dialog visible={!!edit} onDismiss={() => setEdit(null)}>
          <Dialog.Title>{edit?.id ? t('admin.locationEdit') : t('admin.locationNew')}</Dialog.Title>
          <Dialog.Content style={{ gap: 8 }}>
            <TextInput mode="outlined" label={t('admin.locationName')} value={name} onChangeText={setName} />
            <TextInput mode="outlined" label={t('admin.locationDesc')} value={desc} onChangeText={setDesc} />
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setEdit(null)}>{t('common.cancel')}</Button>
            <Button
              loading={busy}
              disabled={busy || !name.trim()}
              onPress={() =>
                save({ id: edit?.id, location: name.trim(), description: desc.trim(), status: edit?.status ?? 1 })
              }>
              {t('common.save')}
            </Button>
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
});

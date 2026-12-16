import { useCallback, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Text, TextInput } from 'react-native-paper';
import { useFocusEffect } from 'expo-router';

import { api } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import type { Category } from '@/lib/types';

function Row({ c }: { c: Category }) {
  const { t } = useT();
  const toast = useToast();
  const inflight = useRef(false);
  const [price, setPrice] = useState(String(c.price));
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (inflight.current) return;
    inflight.current = true;
    setBusy(true);
    try {
      const r = await api<Category>('category_save', { id: c.id, price: Number(price) });
      setPrice(String(r.price));
      toast.show(t('admin.priceSaved'), 'success');
    } catch (e) {
      toast.showError(e);
    } finally {
      inflight.current = false;
      setBusy(false);
    }
  };
  const n = Number(price);
  return (
    <View style={styles.row}>
      <Text variant="titleSmall" style={styles.name}>{c.name}</Text>
      <TextInput
        mode="outlined"
        dense
        style={styles.input}
        label={t('admin.price')}
        value={price}
        onChangeText={(v) => setPrice(v.replace(/[^0-9]/g, ''))}
        keyboardType="numeric"
      />
      <Button mode="contained" onPress={save} disabled={busy || !(n > 0)} loading={busy}>
        {t('common.save')}
      </Button>
    </View>
  );
}

export default function PricesScreen() {
  const toast = useToast();
  const [cats, setCats] = useState<Category[]>([]);
  useFocusEffect(
    useCallback(() => {
      api<Category[]>('categories').then(setCats).catch(toast.showError);
    }, [toast]),
  );
  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {cats.map((c) => <Row key={`${c.id}-${c.price}`} c={c} />)}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { width: 90 },
  input: { flex: 1 },
});

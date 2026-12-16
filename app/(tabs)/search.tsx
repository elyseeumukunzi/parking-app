import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRef, useState } from 'react';
import { FlatList, StyleSheet, View } from 'react-native';
import { Button, Dialog, Portal, Searchbar, Text, TextInput } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CheckoutDialog } from '@/components/CheckoutDialog';
import { ParkingCard } from '@/components/ParkingCard';
import { api } from '@/lib/api';
import { formatRwf, MIN_PLATE_LEN, normalizePlate } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import type { Parking, PayDebtResult, VehicleHistory } from '@/lib/types';

export default function SearchScreen() {
  const { t } = useT();
  const toast = useToast();
  const seq = useRef(0);
  const inflight = useRef(false);
  const [query, setQuery] = useState('');
  const [plate, setPlate] = useState('');
  const [history, setHistory] = useState<VehicleHistory | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Parking | null>(null);
  const [payOpen, setPayOpen] = useState(false);
  const [phone, setPhone] = useState('');
  const [paying, setPaying] = useState(false);
  const [failed, setFailed] = useState(false);

  const load = async (p: string) => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const h = await api<VehicleHistory>('vehicle_history', { plate: p });
      if (mine !== seq.current) return;
      setFailed(false);
      setHistory(h);
    } catch (e) {
      if (mine === seq.current) { setFailed(true); toast.showError(e); }
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  };

  const submit = () => {
    const p = normalizePlate(query);
    if (p.length < MIN_PLATE_LEN) return;
    setQuery(p);
    setPlate(p);
    setHistory(null);
    load(p);
  };

  const openPay = () => {
    setPhone(history?.vehicle?.phone ?? '');
    setPayOpen(true);
  };

  const payAll = async () => {
    if (inflight.current) return;
    inflight.current = true;
    setPaying(true);
    try {
      const r = await api<PayDebtResult>('pay_debt', { plate, phone: phone.trim() || undefined });
      if (!r.sms.sent && !r.sms.dry_run && r.sms.error !== 'No phone') toast.show(t('search.paySmsFailed'), 'info');
      else toast.show(t('search.paySuccess'), 'success');
      setPayOpen(false);
      setHistory((h) => (h ? { ...h, unpaid_total: 0, unpaid_count: 0 } : h));
      load(plate);
    } catch (e) {
      toast.showError(e);
    } finally {
      inflight.current = false;
      setPaying(false);
    }
  };

  const v = history?.vehicle;
  const header = v && history ? (
    <View style={styles.header}>
      <Text variant="titleLarge" style={styles.plate}>{v.plate_number}</Text>
      <Text style={styles.muted}>{v.phone ? t('search.phone', { phone: v.phone }) : t('search.noPhone')}</Text>
      <Text style={styles.muted}>{t('search.paidTotal', { amount: formatRwf(history.paid_total) })}</Text>
      {history.unpaid_total > 0 && (
        <View style={styles.banner}>
          <Text variant="titleMedium" style={styles.bannerText}>
            {t('search.debt', { amount: formatRwf(history.unpaid_total), count: history.unpaid_count })}
          </Text>
          <Button mode="contained" buttonColor="#B91C1C" onPress={openPay}>{t('search.payAll')}</Button>
        </View>
      )}
      {failed && <Button mode="outlined" onPress={() => load(plate)}>{t('common.retry')}</Button>}
    </View>
  ) : null;

  const emptyText = loading ? null : failed ? t('search.failed') : !history ? t('search.hint') : !v ? t('search.notFound') : t('search.noHistory');

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <View style={styles.bar}>
        <Searchbar
          placeholder={t('search.placeholder')}
          value={query}
          onChangeText={(x) => setQuery(normalizePlate(x))}
          onSubmitEditing={submit}
          autoCapitalize="characters"
          autoCorrect={false}
          loading={loading}
        />
        <Button mode="contained" onPress={submit} disabled={loading || query.length < MIN_PLATE_LEN}>{t('search.button')}</Button>
      </View>
      <FlatList
        data={history?.parkings ?? []}
        keyExtractor={(p) => String(p.id)}
        ListHeaderComponent={header}
        renderItem={({ item }) => (
          <ParkingCard
            parking={item}
            showDate
            onPress={item.parking_status === 'active' ? () => setSelected(item) : undefined}
          />
        )}
        ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          emptyText ? (
            <View style={styles.empty}>
              <MaterialCommunityIcons name="magnify" size={56} color="#94A3B8" />
              <Text variant="bodyLarge" style={styles.muted}>{emptyText}</Text>
              {failed && <Button mode="outlined" onPress={() => load(plate)}>{t('common.retry')}</Button>}
            </View>
          ) : null
        }
      />
      <CheckoutDialog
        parking={selected}
        onDismiss={() => setSelected(null)}
        onDone={() => { setSelected(null); load(plate); }}
      />
      <Portal>
        <Dialog visible={payOpen} onDismiss={paying ? undefined : () => setPayOpen(false)}>
          <Dialog.Title>{t('search.payTitle')}</Dialog.Title>
          <Dialog.Content style={{ gap: 12 }}>
            <Text variant="bodyLarge">
              {t('search.payBody', {
                plate, amount: formatRwf(history?.unpaid_total ?? 0), count: history?.unpaid_count ?? 0,
              })}
            </Text>
            <TextInput mode="outlined" label={t('checkout.phone')} value={phone} onChangeText={setPhone}
              keyboardType="phone-pad" />
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setPayOpen(false)} disabled={paying}>{t('common.cancel')}</Button>
            <Button mode="contained" onPress={payAll} disabled={paying} loading={paying}>
              {t('search.payConfirm')}
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F8FAFC' },
  bar: { padding: 16, paddingBottom: 0, gap: 8 },
  content: { padding: 16, paddingBottom: 32 },
  header: { gap: 4, marginBottom: 12 },
  plate: { fontWeight: '700' },
  muted: { color: '#64748B' },
  banner: { backgroundColor: '#FEE2E2', borderRadius: 12, padding: 12, gap: 8, marginTop: 8 },
  bannerText: { color: '#B91C1C', fontWeight: '700' },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 48 },
});

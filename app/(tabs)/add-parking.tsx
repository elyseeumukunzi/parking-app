import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, TextInput as RNTextInput, View } from 'react-native';
import { Button, Chip, SegmentedButtons, Text, TextInput } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';

import { api } from '@/lib/api';
import { formatRwf, MIN_PLATE_LEN, normalizePlate } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import type { Category, Location, Parking, PayStatus, VehicleHistory } from '@/lib/types';

export default function CheckInScreen() {
  const { t } = useT();
  const toast = useToast();
  const plateRef = useRef<RNTextInput>(null);
  const seq = useRef(0);
  const inflight = useRef(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [plate, setPlate] = useState('');
  const [phone, setPhone] = useState('');
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [locationId, setLocationId] = useState<number | null>(null);
  const [amount, setAmount] = useState('');
  const amountTouched = useRef(false);
  const [pay, setPay] = useState<PayStatus>('paid');
  const [debt, setDebt] = useState(0);
  const [already, setAlready] = useState(false);
  const [busy, setBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      (async () => {
        try {
          const [c, l, last] = await Promise.all([
            api<Category[]>('categories'),
            api<Location[]>('locations'),
            AsyncStorage.getItem('lastLocationId'),
          ]);
          setCategories(c);
          setLocations(l);
          setCategoryId((cur) => (c.some((x) => x.id === cur) ? cur : null));
          setLocationId((cur) => {
            const keep = l.some((x) => x.id === cur) ? cur : null;
            return keep ?? (l.find((x) => String(x.id) === last)?.id ?? null);
          });
        } catch (e) {
          toast.showError(e);
        }
      })();
    }, [toast]),
  );

  const pickCategory = (c: Category) => {
    setCategoryId(c.id);
    amountTouched.current = false;
    setAmount(String(c.price));
  };

  const pickLocation = (id: number) => {
    setLocationId(id);
    AsyncStorage.setItem('lastLocationId', String(id));
  };

  const onPlateChange = (v: string) => {
    seq.current++;
    setPlate(normalizePlate(v));
    setDebt(0);
    setAlready(false);
  };

  const lookup = async () => {
    if (plate.length < MIN_PLATE_LEN) return;
    const mine = ++seq.current;
    try {
      const h = await api<VehicleHistory>('vehicle_history', { plate });
      if (mine !== seq.current) return;
      setAlready(h.parkings.some((p) => p.parking_status === 'active'));
      setDebt(h.unpaid_total);
      if (h.vehicle) {
        if (h.vehicle.phone) setPhone(h.vehicle.phone);
        const c = categories.find((x) => x.id === h.vehicle!.category_id);
        if (c) {
          if (amountTouched.current) setCategoryId(c.id); // keep the typed amount
          else pickCategory(c);
        }
      }
    } catch {
      // lookup is only a hint; fail silently
    }
  };

  // debounced lookup while typing (blur and submit also run it)
  useEffect(() => {
    if (plate.length < MIN_PLATE_LEN) return;
    const id = setTimeout(lookup, 600);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plate]);

  const charges = Number(amount);
  const valid = plate.length >= MIN_PLATE_LEN && categoryId !== null && locationId !== null && amount !== '' && charges >= 0 && !Number.isNaN(charges);

  const submit = async () => {
    if (inflight.current) return;
    inflight.current = true;
    setBusy(true);
    try {
      const p = await api<Parking>('checkin', {
        plate,
        category_id: categoryId,
        phone: phone.trim() || undefined,
        location_id: locationId,
        charges,
        payment_status: pay,
      });
      toast.show(t('checkin.success', { plate: p.plate_number }), 'success');
      seq.current++;
      amountTouched.current = false;
      setPlate('');
      setPhone('');
      setDebt(0);
      setAlready(false);
      plateRef.current?.focus();
    } catch (e) {
      toast.showError(e);
    } finally {
      inflight.current = false;
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text variant="headlineSmall" style={styles.title}>{t('tabs.checkin')}</Text>

          <TextInput
            ref={plateRef}
            mode="outlined"
            label={t('checkin.plate')}
            value={plate}
            onChangeText={onPlateChange}
            onBlur={lookup}
            onSubmitEditing={lookup}
            autoCapitalize="characters"
            autoCorrect={false}
          />
          {already && <Text style={styles.error}>{t('checkin.already')}</Text>}
          {debt > 0 && <Text style={styles.info}>{t('checkin.debt', { amount: formatRwf(debt) })}</Text>}

          <TextInput
            mode="outlined"
            label={t('checkin.phone')}
            value={phone}
            onChangeText={setPhone}
            keyboardType="phone-pad"
          />

          <Text variant="titleSmall">{t('checkin.category')}</Text>
          <View style={styles.chips}>
            {categories.map((c) => (
              <Chip key={c.id} selected={categoryId === c.id} onPress={() => pickCategory(c)}>
                {`${c.name} · ${formatRwf(c.price)}`}
              </Chip>
            ))}
          </View>

          <Text variant="titleSmall">{t('checkin.location')}</Text>
          <View style={styles.chips}>
            {locations.map((l) => (
              <Chip key={l.id} selected={locationId === l.id} onPress={() => pickLocation(l.id)}>
                {l.location}
              </Chip>
            ))}
          </View>

          <TextInput
            mode="outlined"
            label={t('checkin.amount')}
            value={amount}
            onChangeText={(v) => { amountTouched.current = true; setAmount(v.replace(/[^0-9]/g, '')); }}
            keyboardType="numeric"
          />

          <SegmentedButtons
            value={pay}
            onValueChange={(v) => setPay(v as PayStatus)}
            buttons={[
              { value: 'paid', label: t('parking.paid') },
              { value: 'unpaid', label: t('parking.unpaid') },
            ]}
          />

          <Button mode="contained" onPress={submit} disabled={!valid || busy} loading={busy} contentStyle={styles.btn}>
            {t('checkin.submit')}
          </Button>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F8FAFC' },
  content: { padding: 16, paddingBottom: 32, gap: 12 },
  title: { fontWeight: '700' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  error: { color: '#B91C1C' },
  info: { color: '#0369A1' },
  btn: { paddingVertical: 6 },
});

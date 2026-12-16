import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { Chip, Text } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CheckoutDialog } from '@/components/CheckoutDialog';
import { ParkingCard } from '@/components/ParkingCard';
import { StatCard } from '@/components/StatCard';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatRwf } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import type { Parking, TodayStats } from '@/lib/types';

export default function HomeScreen() {
  const { t } = useT();
  const { user } = useAuth();
  const toast = useToast();
  const [stats, setStats] = useState<TodayStats | null>(null);
  const [list, setList] = useState<Parking[]>([]);
  const [loc, setLoc] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [selected, setSelected] = useState<Parking | null>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      const [s, l] = await Promise.all([api<TodayStats>('today_stats'), api<Parking[]>('active_parkings')]);
      setStats(s);
      setList(l);
      setLoaded(true);
    } catch (e) {
      toast.showError(e);
    } finally {
      setRefreshing(false);
    }
  }, [toast]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const shown = loc === null ? list : list.filter((p) => p.location_id === loc);

  const header = (
    <View style={styles.header}>
      <Text variant="headlineSmall" style={styles.greeting}>{t('home.greeting', { name: user?.name ?? '' })}</Text>
      <View style={styles.row}>
        <StatCard label={t('home.entries')} value={stats?.total_entries ?? 0} icon="car-multiple" />
        <StatCard label={t('home.active')} value={stats?.active_entries ?? 0} icon="car-clock" color="#0369A1" />
      </View>
      <View style={styles.row}>
        <StatCard label={t('home.unpaid')} value={stats?.unpaid_entries ?? 0} icon="cash-remove" color="#B91C1C" />
        <StatCard label={t('home.revenue')} value={formatRwf(stats?.revenue ?? 0)} icon="cash-check" color="#15803D" />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        <Chip selected={loc === null} onPress={() => setLoc(null)}>{t('home.all')}</Chip>
        {stats?.locations.map((l) => (
          <Chip key={l.id} selected={loc === l.id} onPress={() => setLoc(l.id)}>{`${l.location} (${l.active})`}</Chip>
        ))}
      </ScrollView>
    </View>
  );

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      <FlatList
        data={shown}
        keyExtractor={(p) => String(p.id)}
        ListHeaderComponent={header}
        renderItem={({ item }) => <ParkingCard parking={item} onPress={() => setSelected(item)} />}
        ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} />}
        ListEmptyComponent={
          !loaded ? null : <View style={styles.empty}>
            <MaterialCommunityIcons name="car-off" size={56} color="#94A3B8" />
            <Text variant="bodyLarge" style={{ color: '#64748B' }}>{t('home.empty')}</Text>
          </View>
        }
      />
      <CheckoutDialog
        parking={selected}
        onDismiss={() => setSelected(null)}
        onDone={() => { setSelected(null); load(); }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F8FAFC' },
  content: { padding: 16, paddingBottom: 32 },
  header: { gap: 12, marginBottom: 12 },
  greeting: { fontWeight: '700' },
  row: { flexDirection: 'row', gap: 12 },
  chips: { gap: 8 },
  empty: { alignItems: 'center', gap: 8, paddingVertical: 48 },
});

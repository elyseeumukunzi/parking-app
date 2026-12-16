import { Platform, StyleSheet, View } from 'react-native';
import { Chip, Surface, Text, TouchableRipple } from 'react-native-paper';

import { useT } from '@/lib/i18n';
import { formatDate, formatRwf, formatTime } from '@/lib/format';
import type { Parking } from '@/lib/types';

const PAID = '#15803D';
const UNPAID = '#B91C1C';

function Badge({ text, color }: { text: string; color: string }) {
  return (
    <View style={[styles.badge, { backgroundColor: color }]}>
      <Text style={styles.badgeText}>{text}</Text>
    </View>
  );
}

export function ParkingCard({ parking: p, onPress, showDate }: {
  parking: Parking; onPress?: () => void; showDate?: boolean;
}) {
  const { t } = useT();
  const active = p.parking_status === 'active';
  const paid = p.payment_status === 'paid';
  return (
    <Surface style={styles.card} elevation={1}>
      <TouchableRipple onPress={onPress} disabled={!onPress} style={styles.inner}>
        <View style={{ gap: 6 }}>
          <View style={styles.top}>
            <Text style={styles.plate}>{p.plate_number}</Text>
            <Chip compact>{formatRwf(p.charges)}</Chip>
          </View>
          <Text variant="bodyMedium">
            {[p.category, p.location].filter(Boolean).join(' · ')}
          </Text>
          <Text variant="bodySmall" style={{ color: '#475569' }}>
            {(showDate ? `${formatDate(p.arrival_date)} ` : '') + formatTime(p.arrival_time)}
          </Text>
          <View style={styles.badges}>
            <Badge text={t(paid ? 'parking.paid' : 'parking.unpaid')} color={paid ? PAID : UNPAID} />
            <Badge text={t(active ? 'parking.active' : 'parking.completed')} color={active ? '#0F766E' : '#64748B'} />
          </View>
        </View>
      </TouchableRipple>
    </Surface>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 12, overflow: 'hidden' },
  inner: { padding: 14 },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  plate: {
    fontSize: 26, fontWeight: '700', letterSpacing: 2,
    fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
  },
  badges: { flexDirection: 'row', gap: 8 },
  badge: { paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999 },
  badgeText: { color: '#fff', fontSize: 12, fontWeight: '600' },
});

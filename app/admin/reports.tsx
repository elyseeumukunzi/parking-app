import DateTimePicker from '@react-native-community/datetimepicker';
import { format, startOfMonth, subDays } from 'date-fns';
import { useEffect, useRef, useState } from 'react';
import { FlatList, Platform, StyleSheet, View } from 'react-native';
import { Button, Chip, Menu, Text, TextInput } from 'react-native-paper';

import { ParkingCard } from '@/components/ParkingCard';
import { StatCard } from '@/components/StatCard';
import { api } from '@/lib/api';
import { formatDate, formatRwf } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import type { Location, ReportResult, User } from '@/lib/types';

type Range = 'today' | 'week' | 'month' | 'custom';
const ymd = (d: Date) => format(d, 'yyyy-MM-dd');
const validYmd = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && ymd(new Date(`${s}T00:00:00`)) === s;
const isWeb = Platform.OS === 'web';

function Pick<T extends { id: number }>({ label, items, name, value, onChange }: {
  label: string; items: T[]; name: (i: T) => string; value: number | null; onChange: (id: number | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const cur = items.find((i) => i.id === value);
  return (
    <Menu
      visible={open}
      onDismiss={() => setOpen(false)}
      anchor={<Chip icon="menu-down" selected={value !== null} onPress={() => setOpen(true)}>{cur ? name(cur) : label}</Chip>}>
      <Menu.Item title={label} onPress={() => { onChange(null); setOpen(false); }} />
      {items.map((i) => (
        <Menu.Item key={i.id} title={name(i)} onPress={() => { onChange(i.id); setOpen(false); }} />
      ))}
    </Menu>
  );
}

export default function ReportsScreen() {
  const { t } = useT();
  const toast = useToast();
  const seq = useRef(0);
  const [range, setRange] = useState<Range>('today');
  const [from, setFrom] = useState(ymd(new Date()));
  const [to, setTo] = useState(ymd(new Date()));
  const [picking, setPicking] = useState<'from' | 'to' | null>(null);
  const [userId, setUserId] = useState<number | null>(null);
  const [locId, setLocId] = useState<number | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [locs, setLocs] = useState<Location[]>([]);
  const [report, setReport] = useState<ReportResult | null>(null);
  const [busy, setBusy] = useState(false);

  const generate = async () => {
    const now = new Date();
    let f = ymd(now);
    let e = f;
    if (range === 'week') f = ymd(subDays(now, 6));
    else if (range === 'month') f = ymd(startOfMonth(now));
    else if (range === 'custom') {
      if (!validYmd(from) || !validYmd(to) || from > to) { toast.show(t('report.badDate'), 'error'); return; }
      f = from; e = to;
    }
    const mine = ++seq.current;
    setBusy(true);
    try {
      const r = await api<ReportResult>('report', { from_date: f, to_date: e, user_id: userId ?? undefined, location_id: locId ?? undefined });
      if (mine === seq.current) setReport(r);
    } catch (err) {
      if (mine === seq.current) toast.showError(err);
    } finally {
      if (mine === seq.current) setBusy(false);
    }
  };

  useEffect(() => {
    api<User[]>('users_list').then(setUsers).catch(toast.showError);
    api<Location[]>('locations', { include_inactive: true }).then(setLocs).catch(toast.showError);
    generate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const s = report?.summary;
  const dateBtn = (which: 'from' | 'to', value: string) => (
    <Button mode="outlined" style={{ flex: 1 }} onPress={() => setPicking(which)}>{formatDate(value)}</Button>
  );

  const header = (
    <View style={{ gap: 12 }}>
      <View style={styles.chips}>
        {(['today', 'week', 'month', 'custom'] as const).map((r) => (
          <Chip key={r} selected={range === r} onPress={() => setRange(r)}>{t(`report.${r}`)}</Chip>
        ))}
      </View>
      {range === 'custom' && (
        isWeb ? (
          <View style={styles.chips}>
            <TextInput mode="outlined" dense style={{ flex: 1 }} label={t('report.from')} value={from} onChangeText={setFrom} />
            <TextInput mode="outlined" dense style={{ flex: 1 }} label={t('report.to')} value={to} onChangeText={setTo} />
          </View>
        ) : (
          <View style={styles.chips}>
            {dateBtn('from', from)}
            {dateBtn('to', to)}
          </View>
        )
      )}
      {picking && !isWeb && (
        <DateTimePicker
          mode="date"
          value={new Date(`${picking === 'from' ? from : to}T00:00:00`)}
          onChange={(ev, d) => {
            const which = picking;
            setPicking(null);
            if (ev.type === 'set' && d) (which === 'from' ? setFrom : setTo)(ymd(d));
          }}
        />
      )}
      <View style={styles.chips}>
        <Pick label={t('report.allAttendants')} items={users} name={(u) => u.name} value={userId} onChange={setUserId} />
        <Pick label={t('report.allLocations')} items={locs} name={(l) => l.location} value={locId} onChange={setLocId} />
      </View>
      <Button mode="contained" loading={busy} disabled={busy} onPress={generate}>{t('report.generate')}</Button>
      {s && (
        <>
          <View style={styles.chips}>
            <StatCard label={t('report.entries')} value={s.total_entries} icon="car" />
            <StatCard label={t('report.completed')} value={s.completed_entries} icon="check-circle-outline" />
          </View>
          <View style={styles.chips}>
            <StatCard label={t('report.paidAmount')} value={formatRwf(s.paid_amount)} icon="cash-check" color="#15803D" />
            <StatCard label={t('report.unpaidAmount')} value={formatRwf(s.unpaid_amount)} icon="cash-remove" color="#B91C1C" />
          </View>
          <View style={styles.chips}>
            <StatCard label={t('report.collected')} value={formatRwf(s.collected)} icon="cash-multiple" />
          </View>
          {report.by_attendant.length > 0 && (
            <View style={styles.table}>
              <Text variant="titleSmall">{t('report.byAttendant')}</Text>
              <View style={styles.tr}>
                <Text style={{ flex: 2, fontWeight: '700' }}>{t('report.colName')}</Text>
                <Text style={[styles.num, { fontWeight: '700' }]}>{t('report.colCount')}</Text>
                <Text style={[styles.num, { flex: 2, fontWeight: '700' }]}>{t('report.paidAmount')}</Text>
                <Text style={[styles.num, { flex: 2, fontWeight: '700' }]}>{t('report.unpaidAmount')}</Text>
              </View>
              {report.by_attendant.map((a) => (
                <View key={a.user_id} style={styles.tr}>
                  <Text style={{ flex: 2 }} numberOfLines={1}>{a.name}</Text>
                  <Text style={styles.num}>{a.entries}</Text>
                  <Text style={[styles.num, { flex: 2, color: '#15803D' }]}>{formatRwf(a.paid_amount)}</Text>
                  <Text style={[styles.num, { flex: 2, color: '#B91C1C' }]}>{formatRwf(a.unpaid_amount)}</Text>
                </View>
              ))}
            </View>
          )}
        </>
      )}
    </View>
  );

  return (
    <FlatList
      style={styles.screen}
      contentContainerStyle={{ padding: 16, gap: 12 }}
      data={report?.rows ?? []}
      keyExtractor={(p) => String(p.id)}
      ListHeaderComponent={<>{header}{report?.truncated && <Text style={{ color: '#B45309', marginTop: 12 }}>{t('report.truncated')}</Text>}</>}
      ListEmptyComponent={report ? <Text style={styles.empty}>{t('report.noRows')}</Text> : null}
      renderItem={({ item }) => <ParkingCard parking={item} showDate />}
    />
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F8FAFC' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  table: { gap: 6 },
  tr: { flexDirection: 'row', gap: 6, alignItems: 'center' },
  num: { flex: 1, textAlign: 'right' },
  empty: { textAlign: 'center', marginTop: 16 },
});

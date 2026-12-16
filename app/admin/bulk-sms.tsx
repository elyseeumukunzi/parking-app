import { useCallback, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Chip, Dialog, Portal, Text, TextInput } from 'react-native-paper';

import { api, ApiError } from '@/lib/api';
import { useT } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import type { Location } from '@/lib/types';

const MAX = 459;

export default function BulkSmsScreen() {
  const { t } = useT();
  const toast = useToast();
  const seq = useRef(0);
  const inflight = useRef(false);
  const [locs, setLocs] = useState<Location[]>([]);
  const [locId, setLocId] = useState<number | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [message, setMessage] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(false);
  const cdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (cdTimer.current) clearTimeout(cdTimer.current); }, []);

  useEffect(() => {
    api<Location[]>('locations', { include_inactive: true }).then(setLocs).catch(toast.showError);
  }, [toast]);

  useEffect(() => {
    const mine = ++seq.current;
    setCount(null);
    api<{ recipients: number }>('bulk_sms_preview', { location_id: locId ?? undefined })
      .then((r) => { if (mine === seq.current) setCount(r.recipients); })
      .catch((e) => { if (mine === seq.current) toast.showError(e); });
  }, [locId, toast]);

  const n = message.length;
  const parts = n <= 160 ? 1 : Math.ceil(n / 153);
  const canSend = message.trim() !== '' && n <= MAX && !!count && !busy && !cooldown;

  const send = useCallback(async () => {
    if (inflight.current) return;
    inflight.current = true;
    setBusy(true);
    setConfirm(false);
    try {
      const r = await api<{ sent: number; failed: number; dry_run: boolean; recipients: number }>('bulk_sms_send', {
        location_id: locId ?? undefined,
        message: message.trim(),
      }, { timeoutMs: 600000 });
      toast.show(`${t('sms.result', { sent: r.sent, failed: r.failed })}${r.dry_run ? ` ${t('sms.dryRun')}` : ''}`, r.failed ? 'info' : 'success');
      setMessage('');
    } catch (e) {
      if (e instanceof ApiError && (e.status === 0 || e.status >= 500)) {
        // timeout, network drop or gateway 5xx: the server may still be sending, block a retry for 60 s
        toast.show(t('sms.maybeSending'), 'error');
        setCooldown(true);
        cdTimer.current = setTimeout(() => setCooldown(false), 60000);
      } else toast.showError(e);
    } finally {
      inflight.current = false;
      setBusy(false);
    }
  }, [locId, message, t, toast]);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="handled">
      <View style={styles.chips}>
        <Chip selected={locId === null} onPress={() => setLocId(null)}>{t('sms.all')}</Chip>
        {locs.map((l) => (
          <Chip key={l.id} selected={locId === l.id} onPress={() => setLocId(l.id)}>{l.location}</Chip>
        ))}
      </View>
      <Text variant="titleMedium">{t('sms.recipients', { count: count ?? '...' })}</Text>
      <TextInput
        mode="outlined"
        multiline
        numberOfLines={6}
        label={t('sms.message')}
        value={message}
        onChangeText={setMessage}
        error={n > MAX}
        style={{ minHeight: 140 }}
      />
      <Text style={{ textAlign: 'right', color: n > MAX ? '#B91C1C' : '#475569' }}>{t('sms.counter', { n, parts })}</Text>
      <Button mode="contained" icon="send" loading={busy} disabled={!canSend} onPress={() => setConfirm(true)}>{t('sms.send')}</Button>
      <Portal>
        <Dialog visible={confirm} onDismiss={() => setConfirm(false)}>
          <Dialog.Title>{t('sms.confirmTitle')}</Dialog.Title>
          <Dialog.Content><Text>{t('sms.confirmBody', { count: count ?? 0 })}</Text></Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setConfirm(false)}>{t('common.cancel')}</Button>
            <Button onPress={send}>{t('sms.send')}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#F8FAFC' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
});

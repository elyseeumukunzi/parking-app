import { useState } from 'react';
import { Button, Dialog, Portal, SegmentedButtons, Text, TextInput } from 'react-native-paper';

import { api } from '@/lib/api';
import { formatRwf } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { useToast } from '@/lib/toast';
import type { CheckoutResult, Parking, PayStatus } from '@/lib/types';

export function CheckoutDialog({ parking, onDismiss, onDone }: {
  parking: Parking | null; onDismiss(): void; onDone(r: CheckoutResult): void;
}) {
  const { t } = useT();
  const toast = useToast();
  const [pay, setPay] = useState<PayStatus>('unpaid');
  const [phone, setPhone] = useState('');
  const [pending, setPending] = useState(false);

  // Reset form during render when a different parking opens (avoids a stale-value frame).
  const [prevId, setPrevId] = useState<number | null>(null);
  if ((parking?.id ?? null) !== prevId) {
    setPrevId(parking?.id ?? null);
    if (parking) { setPay(parking.payment_status); setPhone(parking.phone ?? ''); }
  }

  const confirm = async () => {
    if (!parking) return;
    setPending(true);
    try {
      const r = await api<CheckoutResult>('checkout', { parking_id: parking.id, payment_status: pay, phone });
      if (!r.sms.sent && !r.sms.dry_run && r.sms.error !== 'No phone') toast.show(t('checkout.smsFailed'), 'info');
      else toast.show(t('checkout.success'), 'success');
      onDone(r);
    } catch (e) {
      toast.showError(e);
    } finally {
      setPending(false);
    }
  };

  return (
    <Portal>
      <Dialog visible={!!parking} onDismiss={pending ? undefined : onDismiss}>
        <Dialog.Title>{t('checkout.title')}</Dialog.Title>
        <Dialog.Content style={{ gap: 12 }}>
          {parking && (
            <Text variant="bodyLarge">
              {t('checkout.summary', {
                plate: parking.plate_number, category: parking.category ?? '', charges: formatRwf(parking.charges),
              })}
            </Text>
          )}
          <SegmentedButtons
            value={pay}
            onValueChange={(v) => setPay(v as PayStatus)}
            buttons={[
              { value: 'paid', label: t('parking.paid') },
              { value: 'unpaid', label: t('parking.unpaid') },
            ]}
          />
          <TextInput mode="outlined" label={t('checkout.phone')} value={phone} onChangeText={setPhone}
            keyboardType="phone-pad" />
        </Dialog.Content>
        <Dialog.Actions>
          <Button onPress={onDismiss} disabled={pending}>{t('common.cancel')}</Button>
          <Button mode="contained" onPress={confirm} disabled={pending} loading={pending}>
            {t('checkout.confirm')}
          </Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

import React, { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Button, Chip, Text, TextInput } from 'react-native-paper';

import { theme } from '@/constants/theme';
import { useAuth } from '@/lib/auth';
import { useT } from '@/lib/i18n';
import { useToast } from '@/lib/toast';

export default function LoginScreen() {
  const { t, lang, setLang } = useT();
  const { login } = useAuth();
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [pending, setPending] = useState(false);

  const submit = async () => {
    if (!email.trim() || !password) return toast.show(t('login.missing'), 'error');
    setPending(true);
    try {
      await login(email.trim(), password);
    } catch (e) {
      toast.showError(e);
      setPending(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <View style={styles.langRow}>
          {(['rw', 'en'] as const).map((l) => (
            <Chip key={l} selected={lang === l} onPress={() => setLang(l)}>
              {t(`lang.${l}`)}
            </Chip>
          ))}
        </View>
        <Text variant="displaySmall" style={styles.brand}>MUSESU Parking</Text>
        <Text variant="bodyLarge" style={styles.tagline}>{t('login.tagline')}</Text>
        <TextInput
          mode="outlined"
          label={t('login.email')}
          value={email}
          onChangeText={setEmail}
          keyboardType="email-address"
          autoCapitalize="none"
          autoCorrect={false}
          style={styles.input}
        />
        <TextInput
          mode="outlined"
          label={t('login.password')}
          value={password}
          onChangeText={setPassword}
          secureTextEntry={!show}
          autoCapitalize="none"
          onSubmitEditing={submit}
          right={
            <TextInput.Icon
              icon={show ? 'eye-off' : 'eye'}
              onPress={() => setShow(!show)}
              accessibilityLabel={t(show ? 'login.hide' : 'login.show')}
            />
          }
          style={styles.input}
        />
        <Button mode="contained" onPress={submit} loading={pending} disabled={pending} contentStyle={styles.btn}>
          {t('login.submit')}
        </Button>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: '#fff' },
  container: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  langRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginBottom: 24 },
  brand: { color: theme.colors.primary, fontWeight: '700', textAlign: 'center' },
  tagline: { textAlign: 'center', marginBottom: 32, opacity: 0.7 },
  input: { marginBottom: 16 },
  btn: { paddingVertical: 6 },
});

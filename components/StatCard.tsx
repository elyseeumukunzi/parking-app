import { MaterialCommunityIcons } from '@expo/vector-icons';
import { StyleSheet, View } from 'react-native';
import { Surface, Text } from 'react-native-paper';

import { theme } from '@/constants/theme';

type IconName = React.ComponentProps<typeof MaterialCommunityIcons>['name'];

export function StatCard({ label, value, icon, color = theme.colors.primary }: {
  label: string; value: string | number; icon: string; color?: string;
}) {
  return (
    <Surface style={styles.card} elevation={1}>
      <View style={styles.row}>
        <MaterialCommunityIcons name={icon as IconName} size={22} color={color} />
        <Text variant="bodySmall" style={styles.label} numberOfLines={1}>{label}</Text>
      </View>
      <Text variant="headlineSmall" style={{ color, fontWeight: '700' }} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
    </Surface>
  );
}

const styles = StyleSheet.create({
  card: { flex: 1, padding: 12, borderRadius: 12, gap: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  label: { flex: 1, color: '#475569' },
});

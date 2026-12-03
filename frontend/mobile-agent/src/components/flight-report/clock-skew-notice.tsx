import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { clockSkewWarning, subscribeServerClock } from '../../synchronization/server-clock';
import { colors } from '../../theme/colors';
import { radius, space } from '../../theme/tokens';

/**
 * While the tablet's clock is off by more than ELEVANT tolerates, a notice says so (3-N18): the captured times are
 * corrected anyway. CN-66: it is its own full-width line under the screen's header, never inside the connection pill's
 * row or column, where it was cut on «Inicio» and squeezed into a narrow column on the operation's board.
 */
export function ClockSkewNotice({ style }: { style?: StyleProp<ViewStyle> } = {}) {
  const [offset, setOffset] = useState(0);
  useEffect(() => subscribeServerClock(setOffset), []);
  const warning = clockSkewWarning(offset);
  if (!warning) return null;
  return (
    <View accessibilityLiveRegion="polite" testID="clock-skew-notice" style={[styles.notice, style]}>
      <Ionicons name="time-outline" size={18} color={colors.warning} />
      <Text style={styles.text}>{warning}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md,
    borderRadius: radius.md, backgroundColor: colors.paleOrange },
  text: { flex: 1, minWidth: 0, color: colors.warning, fontSize: 13, fontWeight: '700' },
});

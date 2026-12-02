import type { RampReviewFeedbackResponse } from '@elevant/api-client';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';
import { colors } from '../theme/colors';
import { radius, space, type } from '../theme/tokens';
import { Hint, Notice, PrimaryButton, type IconName } from './ui';

/**
 * CN-58/57: where the correction of an operation OCC returned stands for the agent.
 * - `returned`: OCC returned it and the correction is not open yet. The start card, «Servicios» and «Cierre» show the
 *   way out, so no tab is a dead end.
 * - `open`: the correction is open (the operation runs again and OCC's decision stays as history), or the device keeps
 *   one ELEVANT did not confirm. The summary keeps OCC's reason in sight while the agent corrects.
 */
export type ReturnedCorrectionStage = 'returned' | 'open';

/** What the screen says once the agent tapped ABRIR CORRECCIÓN: ELEVANT opened it, or why it did not. */
export type ReturnedCorrectionNotice = Readonly<{
  tone: 'success' | 'warning' | 'error';
  title: string;
  message: string;
}>;

/** The correction's stage from ELEVANT's status of the operation, its last review and what the device keeps. */
export function returnedCorrectionStage(
  operationStatus: string,
  review: RampReviewFeedbackResponse | null | undefined,
  pending: boolean,
): ReturnedCorrectionStage | null {
  if (operationStatus === 'Returned') return 'returned';
  return review?.status === 'Returned' || pending ? 'open' : null;
}

/** Why ABRIR CORRECCIÓN is off, in the words of the hand-off's own hint; null when nothing holds it. */
function blockedReason(cached: boolean, otherBusy: boolean): Readonly<{ icon: IconName; text: string }> | null {
  if (cached && otherBusy) {
    return { icon: 'cloud-offline-outline', text: 'Para abrir la corrección, actualiza el detalle con señal y espera a ' +
      'que terminen los cambios en curso.' };
  }
  if (cached) return { icon: 'cloud-offline-outline', text: 'Para abrir la corrección, actualiza el detalle con señal.' };
  if (otherBusy) {
    return { icon: 'time-outline', text: 'Para abrir la corrección, espera a que terminen los cambios en curso.' };
  }
  return null;
}

/**
 * CN-58/57: one block for the correction of a returned operation, the same wherever the agent looks: «Devuelta por OCC
 * · Revisión N», OCC's reason, what opening the correction does and ABRIR CORRECCIÓN. Every place shares the screen's
 * one command and its busy state, so a tap opens the correction once. The correction opens only on what ELEVANT just
 * answered: on the saved copy, or while another command goes out, the button is off and says why.
 */
export function ReturnedCorrection({
  cached,
  framed = false,
  notice,
  onOpen,
  opening,
  otherBusy,
  pending,
  review,
  stage,
}: Readonly<{
  /** The view is the device's saved copy. */
  cached: boolean;
  /** Its own card, above the services and in the close; in the start card, that card is its frame. */
  framed?: boolean;
  notice: ReturnedCorrectionNotice | null;
  /** Asks the agent to confirm, then opens the correction (the screen's one command). */
  onOpen: () => void;
  /** The correction is being opened. */
  opening: boolean;
  /** Another command of the operation is still going out. */
  otherBusy: boolean;
  /** The device keeps a correction ELEVANT did not confirm: the button sends it again with its key. */
  pending: boolean;
  review: RampReviewFeedbackResponse | null | undefined;
  stage: ReturnedCorrectionStage;
}>) {
  const returned = stage === 'returned';
  const actionable = returned || pending;
  const blocked = blockedReason(cached, otherBusy);
  const revision = review?.revisionNumber;
  return (
    <View style={[styles.block, framed && styles.framed]}>
      <View style={styles.header}>
        <View style={styles.icon}>
          <Ionicons name="arrow-undo-outline" size={22} color={colors.danger} />
        </View>
        <View style={styles.copy}>
          <Text accessibilityRole="header" style={styles.title}>
            {returned
              ? `Devuelta por OCC${revision ? ` · Revisión ${revision}` : ''}`
              : 'Corrección en curso'}
          </Text>
          <Text style={styles.subtitle}>
            {returned ? 'Motivo de devolución:' : `Revisión ${revision ?? '—'} · Motivo de devolución:`}
          </Text>
        </View>
      </View>
      <Text style={styles.reason}>{review?.returnReason ?? 'Actualiza el detalle para consultar el motivo.'}</Text>
      <Hint>
        {returned
          ? 'Al abrir la corrección empiezas un checklist nuevo, vacío, y puedes corregir los servicios. Lo que ' +
            'enviaste queda como historial.'
          : 'El checklist y los servicios enviados se conservan como historial.'}
      </Hint>
      {actionable && (
        <PrimaryButton
          disabled={cached || opening || otherBusy || (!pending && !review?.returnReason)}
          icon={pending ? 'refresh-outline' : 'create-outline'}
          onPress={onOpen}
          title={opening ? 'ABRIENDO…' : pending ? 'REINTENTAR CORRECCIÓN' : 'ABRIR CORRECCIÓN'}
        />
      )}
      {actionable && !opening && blocked && (
        <Hint icon={blocked.icon} tone="warning">{blocked.text}</Hint>
      )}
      {notice && (
        <Notice
          message={notice.message}
          title={notice.title}
          tone={notice.tone === 'success' ? 'success' : notice.tone === 'warning' ? 'warning' : 'danger'}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: space.md },
  framed: {
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: colors.redLine,
    backgroundColor: colors.white,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  icon: {
    width: 48,
    height: 48,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.paleRed,
  },
  copy: { flex: 1, minWidth: 0 },
  title: { ...type.title, color: colors.ink },
  subtitle: { color: colors.muted, fontSize: 13, lineHeight: 18, marginTop: 2 },
  reason: {
    color: colors.ink,
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 21,
    padding: space.md,
    borderRadius: radius.sm,
    backgroundColor: colors.paleRed,
  },
});

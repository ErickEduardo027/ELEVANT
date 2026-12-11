import { useId } from 'react';
import { useTranslation } from '../../i18n/LanguageScope';
import { describeReasons } from '../../services/occCoverageService';
import OccButton from '../occ-ui/OccButton';
import OccDialog from '../occ-ui/OccDialog';
import OccGlyph from '../occ-ui/OccGlyph';
import { coverageMessages } from './coverageMessages';
import { useFocusFallback } from './useFocusFallback';

// What «Cobertura» and «Configuración» share (10 de diciembre de 2026): the classes of their layout and of a check
// box, the slab that says why a command did not go through, and the dialog that asks before one that removes something.

// Template C of the design («Mesa de trabajo»): the board at the left and the form docked at the right from 1280 px.
export const MASTER_DETAIL = 'grid min-w-0 items-start gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(22rem,26rem)]';
// A check box on its label: the box in cyan once ticked (it is chosen), 32 px high with a mouse and 44 px on touch.
export const CHECK = 'inline-flex min-h-8 items-start gap-2 py-1.5 text-sm text-occ-text [@media(pointer:coarse)]:min-h-11';
export const CHECKBOX = 'mt-0.5 h-4 w-4 shrink-0 accent-occ-accent';
export const LINK = 'font-semibold text-occ-accent underline underline-offset-2';

/**
 * What a refused or failed command says: the amber slab with its triangle, its first sentence (`message`) and each
 * reason under it (`items`), as an alert. Nothing while there is nothing to say.
 */
export function CoverageProblem({ message, items = [], className = '' }) {
  if (!message && items.length === 0) return null;
  return (
    <div role="alert" className={`flex items-start gap-2 rounded-md border border-occ-line bg-occ-warn-soft px-3 py-2 text-sm text-occ-text ${className}`}>
      <OccGlyph name="attention" className="mt-0.5" />
      <div className="min-w-0">
        {message ? <p className="font-semibold">{message}</p> : null}
        {items.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-5">{items.map(text => <li key={text}>{text}</li>)}</ul>}
      </div>
    </div>
  );
}

/**
 * A failed command as CoverageProblem shows it: `message` (the service's sentence unless the screen names it better)
 * and each rule it broke, in words (describeReasons).
 */
export const problemOf = (failure, message = failure?.message) => (failure
  ? { message, items: describeReasons(failure.reasons, failure.missingPermits) } : null);

/**
 * Asks before a command that removes something (10-dic: «Liberar», «Quitar regla»): an alertdialog that starts on
 * «Cancelar», says in `body` what changes, and shows the command's `problem` in it when it fails. While `busy` the
 * confirmation says so (`busyLabel`) and the dialog waits for the answer; «Cancelar» says why it waits. On closing,
 * the focus goes back to the button that opened it or, when what it removed took that button away, to `fallbackRef`.
 */
export function CoverageConfirm({ open, title, body, confirmLabel, busyLabel, busy = false, problem, onConfirm, onClose,
  fallbackRef }) {
  const { t } = useTranslation(coverageMessages);
  const bodyId = useId();
  useFocusFallback(open, fallbackRef);
  return (
    <OccDialog open={open} onClose={onClose} tone="danger" title={title} busy={busy} descriptionId={bodyId}
      footer={(
        <>
          <OccButton data-occ-dialog-cancel="" disabled={busy} disabledReason={t('confirm.wait')} reasonClassName="sr-only"
            onClick={onClose}>
            {t('confirm.cancel')}
          </OccButton>
          <OccButton variant="danger" busy={busy} busyLabel={busyLabel} onClick={onConfirm}>{confirmLabel}</OccButton>
        </>
      )}>
      <div className="flex flex-col gap-3">
        {problem ? <CoverageProblem {...problem} /> : null}
        <p id={bodyId}>{body}</p>
      </div>
    </OccDialog>
  );
}

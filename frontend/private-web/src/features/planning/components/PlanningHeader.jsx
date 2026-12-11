import { useId } from 'react';
import OccButton from '../../occ-ui/OccButton';
import DisabledReason from '../../../components/DisabledReason';
import { reasonList } from '../../../components/reasonList';
import OccToolbar from '../../occ-ui/OccToolbar';
import { PlusIcon, UploadIcon } from './icons';
import { RefreshCwIcon } from '../../dashboard/components/icons';
import { useTranslation } from '../../../i18n/LanguageScope';
import { planningMessages } from '../planningMessages';

// The bar of Planificación (design E.1 template C, occ-ui/OccToolbar.jsx): the page's `h1`, the count of the day's
// turnarounds on its line, and «Nuevo vuelo», «Importar vuelos» and «Actualizar». A command that waits says why under
// the buttons and in its title (10-dic: the station and date, the day's planning still loading or not read, the access).
// `children` are the controls that scope the page (the filters).
function ActionButton({ icon: ActionIcon, label, onClick, disabled, reason, reasonId, primary = false }) {
  return (
    <OccButton variant={primary ? 'primary' : 'secondary'} onClick={onClick} disabled={disabled}
      title={disabled ? reason : label} aria-describedby={disabled ? reasonId : undefined}>
      <ActionIcon className="h-4 w-4" aria-hidden="true" />
      {label}
    </OccButton>
  );
}

export default function PlanningHeader({ onRefresh, onCreate, canCreate = false, onImport, canImport = false, count = null,
  createReason = null, importReason = null, children }) {
  const { t } = useTranslation(planningMessages);
  const reasonId = useId();
  const createWaits = createReason ?? t('header.unavailable');
  const importWaits = importReason ?? t('header.unavailable');
  // One line for both when they wait for the same thing.
  const reasons = reasonList([!canCreate && createWaits, !canImport && importWaits]);
  return (
    <OccToolbar
      title={t('header.title')}
      summary={Number.isInteger(count) ? t('page.summary', { count }) : null}
      actions={(
        <>
          <ActionButton icon={PlusIcon} label={t('header.newFlight')} onClick={onCreate} disabled={!canCreate}
            reason={createWaits} reasonId={reasonId} primary />
          <ActionButton icon={UploadIcon} label={t('header.importFlights')} onClick={onImport} disabled={!canImport}
            reason={importWaits} reasonId={reasonId} />
          <ActionButton icon={RefreshCwIcon} label={t('header.refresh')} onClick={onRefresh} />
          <DisabledReason id={reasonId} reason={reasons} className="basis-full text-right" />
        </>
      )}
    >
      {children}
    </OccToolbar>
  );
}

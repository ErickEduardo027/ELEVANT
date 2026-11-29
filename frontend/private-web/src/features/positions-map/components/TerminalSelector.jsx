import OccSegmented from '../../occ-ui/OccSegmented';
import { TERMINAL_FILTERS } from '../positionsMapMappers';
import { useTranslation } from '../../../i18n/LanguageScope';
import { positionsMapMessages } from '../positionsMapMessages';

// The terminals as a segmented control (occ-ui/OccSegmented.jsx): a group of toggle buttons, «Todas» first. A click on
// the chosen one is heard too (POS-03): it frames its stands again.
export default function TerminalSelector({ active, onChange }) {
  const { t } = useTranslation(positionsMapMessages);
  return (
    <OccSegmented label={t('terminals.filterLabel')} value={active} onChange={onChange} reselect
      options={TERMINAL_FILTERS.map(({ id }) => ({ id, label: t(`terminals.filters.${id}`) }))} />
  );
}

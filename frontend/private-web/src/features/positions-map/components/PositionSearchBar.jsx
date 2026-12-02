import { SearchIcon } from '../../flight-monitoring/components/icons';
import OccField, { occControlClass } from '../../occ-ui/OccField';
import { useTranslation } from '../../../i18n/LanguageScope';
import { positionsMapMessages } from '../positionsMapMessages';

// «Buscar posición»: filters the list while it holds text, and Enter opens the stand it names or selects the aircraft
// with that flight, callsign or registration. The field is never narrower than its placeholder (16 rem, QA of
// 2026-11-28, POS-11) and the not-found line floats, so the bar keeps its height: under the whole bar (QA of 2026-11-29,
// `below`), never over «Lista de posiciones», which a narrow bar wraps under the field.
export const POSITION_SEARCH_FIELD_CLASS = 'w-full min-w-[16rem] max-w-[22rem] flex-1';

export default function PositionSearchBar({ value, onChange, onSubmit, notFound = false }) {
  const { t } = useTranslation(positionsMapMessages);
  return (
    <OccField label={t('search.label')} error={notFound ? t('search.notFound') : undefined} errorPlacement="below"
      className={POSITION_SEARCH_FIELD_CLASS}>
      {control => (
        <span className="relative block">
          <SearchIcon aria-hidden="true"
            className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-occ-muted" />
          <input {...control} type="text" value={value}
            onChange={event => onChange(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter') onSubmit?.(value);
            }}
            placeholder={t('search.placeholder')}
            className={`w-full pl-8 ${occControlClass({ kind: 'input' })}`} />
        </span>
      )}
    </OccField>
  );
}

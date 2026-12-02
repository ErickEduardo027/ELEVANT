'use client';

import { useTranslation } from '../../../i18n/LanguageScope';
import OccFloatingPanel from '../../occ-ui/OccFloatingPanel';
import { OccRemoteView } from '../../occ-ui/OccPanel';
import OccStatTile, { OccStatList } from '../../occ-ui/OccStatTile';
import { consoleMessages } from './consoleMessages';

// «Cifras de la jornada» (contratos 2.5, design D.1): the six figures of the day (consoleModel.js: buildFigures). Over
// the map (CN-32; floating since M1) they are one strip along its top edge (`strip`), its title at the left and the
// figures in a row, divided by joints; in the fallback grid, a panel of tiles. A figure whose read has not answered
// shows «—», never a zero nobody counted; only «Sin recursos» asks for attention, and only above zero («cabina oscura»:
// normal figures carry no hue). «En operación» keeps counting an operation still open an hour after its aircraft left,
// and says how many are, on a line of their own with the amber triangle (N30, D-N30): «1 abierta tras la salida».

const FIGURES = Object.freeze([
  { id: 'turnarounds', tone: 'neutral', href: '/admin-occ/planning' },
  { id: 'inOperation', tone: 'neutral', detail: 'openAfterDeparture', detailTone: 'attention' },
  { id: 'arriving60', tone: 'neutral' },
  { id: 'needsResources', tone: 'attention', href: '/admin-occ/planning' },
  { id: 'toReview', tone: 'neutral', href: '/admin-occ/review' },
  { id: 'completed', tone: 'neutral' },
]);

// The strip never wraps (PAN-12, 29 November 2026): a second row of figures covered the map under it at 1366 and
// 1440 px. Its six tiles share the line, with a narrower padding below 1600 px. A label that does not fit its tile
// takes a second, tight line instead of an ellipsis (QA of confirmation, 2026-11-29: «Llegan en …», «En operac…»,
// «Sin recurs…» and «Completa…» at 1366 and 1440 px); OccStatTile's `compact` keeps the whole label in its title and
// in the DOM, and the hint too. Below 1600 px the button says «Cifras» (OccFloatingPanel's `shortTitle`), so the
// tiles get the width the long title took at 1440 px.
// Round 3 of the QA of 2 December 2026 (cifras): at 1366 px «Completadas» still broke inside the word («Completada» over
// «s»), as OccStatTile's compact label may break a word that does not fit. In the strip a label breaks between words
// only: each tile is at least as wide as its longest word (min-content, without hyphens or a break inside a word), and
// the six share what is left of the line.
const STRIP_LIST = 'flex h-full flex-nowrap items-stretch divide-x divide-occ-line';
const STRIP_TILE = '!min-w-min flex-1 basis-0 px-1.5 py-1 min-[1600px]:px-3 '
  + '[&_dt_span]:hyphens-none [&_dt_span]:[overflow-wrap:normal]';

/** The line a figure says of its count `figures[figure.detail]`, once it is above zero; `null` otherwise. */
function detailOf(figure, figures, t) {
  const count = figure.detail ? figures?.[figure.detail] : null;
  if (!Number.isFinite(count) || count <= 0) return null;
  return t(count === 1 ? `figures.${figure.detail}One` : `figures.${figure.detail}`, { count });
}

/**
 * The figures panel. `figures` is buildFigures' model and `state` the remote state of the planning snapshot, which most
 * figures come from (`{ status, staleSince, onRetry }`). A day without turnarounds (`empty`) is a day the planning
 * answered: its figures are counted, zeros included, next to «Llegan en 60 min» and «Por revisar», which come from the
 * map flights and the review queue. `strip` draws them as the one line along the top of the map: the header beside
 * the figures (`row`), the tiles a size smaller and «Cifras» on the button below 1600 px; otherwise a panel of tiles,
 * whatever its `layout`.
 */
export default function FiguresPanel({
  figures, state, labels, timeZone, measureRef, layout = 'float', strip = false, defaultFolded = false, className = '',
}) {
  const { t } = useTranslation(consoleMessages);
  const shown = state?.status === 'empty' ? { ...state, status: 'success' } : state;
  return (
    <OccFloatingPanel ref={measureRef} panelId="figures" title={t('panels.figures')} layout={layout}
      shortTitle={strip ? t('panels.figuresShort') : undefined} orientation={strip ? 'row' : 'column'}
      defaultFolded={defaultFolded} className={className}>
      <OccRemoteView {...shown} labels={labels} timeZone={timeZone} className={strip ? 'h-full' : ''}>
        <OccStatList label={t('panels.figures')}
          className={strip
            ? STRIP_LIST
            : 'grid grid-cols-[repeat(auto-fit,minmax(6rem,1fr))] gap-x-4 gap-y-3 px-3 py-2'}>
          {FIGURES.map(figure => (
            <OccStatTile key={figure.id} label={t(`figures.${figure.id}`)} hint={t(`figures.${figure.id}Hint`)}
              value={figures?.[figure.id] ?? null} tone={figure.tone} href={figure.href}
              isLowerBound={figure.id === 'toReview' && figures?.toReviewIsLowerBound === true}
              detail={detailOf(figure, figures, t)} detailTone={figure.detailTone} compact={strip}
              className={strip ? STRIP_TILE : ''} />
          ))}
        </OccStatList>
      </OccRemoteView>
    </OccFloatingPanel>
  );
}

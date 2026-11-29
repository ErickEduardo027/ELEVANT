import { useMemo, useState } from 'react';
import { sortByStandCode } from '../../services/standCodes';
import { matchesPositionSearch, matchesTerminalFilter } from './positionsMapMappers';

export function usePositionsMapFilters(positions) {
  const [search, setSearch] = useState('');
  const [terminalFilter, setTerminalFilter] = useState('all');

  // The map draws the stands of the chosen terminal whatever the search says (QA of 2026-11-28, POS-04): a search never
  // empties the apron.
  const terminalPositions = useMemo(
    () => positions.filter(position => matchesTerminalFilter(position, terminalFilter)),
    [positions, terminalFilter]
  );
  // «Lista de posiciones» also follows the search, in natural order of the stand codes (services/standCodes.js): A1,
  // A2… A10, AN1, B20.
  const filteredPositions = useMemo(
    () => sortByStandCode(terminalPositions.filter(position => matchesPositionSearch(position, search)),
      position => position.id),
    [terminalPositions, search]
  );

  return { search, setSearch, terminalFilter, setTerminalFilter, terminalPositions, filteredPositions };
}

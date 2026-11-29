import { useState } from 'react';
import { NO_OBSERVATIONS, nextStandObservations } from './standObservations';

/**
 * The stands that read an aircraft parked by ADS-B (standObservations.js: «Ocupado · obs.»), for the stand display
 * (useStandDisplay's `observedByStand`): `Map<code, observation>`, read again at each new `stands` or `aircraft` (each
 * read of the map situation) from the previous reading, which this hook keeps. Its identity holds while what it says
 * is the same, so the stands and the map write nothing between two reads of the same parking. `aircraft` is the map
 * situation's (`live.situation.aircraft`); without it, nothing is read.
 */
export function useStandObservations(stands, aircraft) {
  const [held, setHeld] = useState(() => ({
    stands, aircraft, reading: nextStandObservations(NO_OBSERVATIONS, { stands, aircraft }),
  }));
  if (held.stands !== stands || held.aircraft !== aircraft) {
    const reading = nextStandObservations(held.reading, { stands, aircraft });
    setHeld({ stands, aircraft, reading });
    return reading.observed;
  }
  return held.reading.observed;
}

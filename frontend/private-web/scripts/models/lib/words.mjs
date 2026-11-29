// The Spanish words of the change log the build writes into NOTICE.md and manifest.json (TRA-12, QA of 2026-11-28):
// one piece is «Quitada 1 pieza», never «Quitadas 1 piezas».

/** «1 pieza» or «3 piezas». */
export const counted = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** «Quitada 1 pieza» or «Quitadas 3 piezas». */
export const removed = (n, one, many) => `${n === 1 ? 'Quitada' : 'Quitadas'} ${counted(n, one, many)}`;

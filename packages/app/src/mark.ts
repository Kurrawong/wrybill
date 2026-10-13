/**
 * The wrybill mark: two stacked cards, the front one drawn out into a bill that bends right,
 * as the wrybill's does. The back card takes the accent, the front the ink.
 */
export const MARK_VIEWBOX = '6 2 116 116';
export const MARK_BACK = 'M44 52 H80 Q94 52 94 66 V102 Q94 116 80 116 H44 Q30 116 30 102 V66 Q30 52 44 52 Z';
export const MARK_FRONT = 'M28 36 H50 C60 36 66 30 72 22 C82 10 98 6 118 6 C104 14 92 26 86 40 C82 48 80 56 80 64 V88 C80 96 74 102 66 102 H28 C20 102 14 96 14 88 V50 C14 42 20 36 28 36 Z';

/** The mark as a standalone SVG in two colours, for the favicon. */
export const markSvg = (ink: string, accent: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${MARK_VIEWBOX}"><path d="${MARK_BACK}" fill="${accent}"/><path d="${MARK_FRONT}" fill="${ink}"/></svg>`;

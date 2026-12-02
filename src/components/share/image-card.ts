export const IMAGE_CARD_WIDTH = 480;
const MAX_CANVAS_AREA = 16_777_216;
const MAX_CANVAS_SIDE = 32_767;

/** Largest pixel ratio (up to 2) that keeps the PNG within the canvas limits
 * of iOS Safari (area) and Chrome / Firefox (side). Below 1 the card is too
 * long to render. */
export function imageCardScale(height: number): number {
  return Math.min(
    2,
    Math.sqrt(MAX_CANVAS_AREA / (IMAGE_CARD_WIDTH * height)),
    MAX_CANVAS_SIDE / height,
  );
}

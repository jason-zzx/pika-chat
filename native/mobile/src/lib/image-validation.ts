const FREEFORM_SIZE_PATTERN = /^(\d+)x(\d+)$/;

/**
 * Validates freeform `"WxH"` custom image sizes using identical rules to
 * `src/lib/image-capabilities.ts#validateFreeformSize`.
 */
export function validateFreeformSize(
  size: string,
  constraints?: ImageFreeformConstraints,
): boolean {
  const match = FREEFORM_SIZE_PATTERN.exec(size);
  if (!match) return false;
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return false;
  }
  if (!constraints) return true;
  const ratio = width / height;
  const pixels = width * height;
  return (
    (constraints.divisibleBy === undefined ||
      (width % constraints.divisibleBy === 0 &&
        height % constraints.divisibleBy === 0)) &&
    (constraints.ratioMin === undefined || ratio >= constraints.ratioMin) &&
    (constraints.ratioMax === undefined || ratio <= constraints.ratioMax) &&
    (constraints.maxSide === undefined ||
      Math.max(width, height) <= constraints.maxSide) &&
    (constraints.minSide === undefined ||
      Math.min(width, height) >= constraints.minSide) &&
    (constraints.minPixels === undefined || pixels >= constraints.minPixels) &&
    (constraints.maxPixels === undefined || pixels <= constraints.maxPixels)
  );
}

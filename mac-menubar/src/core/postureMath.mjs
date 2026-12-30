/**
 * VitalGuard On-Device Camera Posture & Dark-Room Heuristic Math
 * Zero electron imports. Zero disk/network persistence. Zero pixel data ever returned.
 * Processes a small RGBA buffer (e.g. 64x48) strictly in RAM and computes:
 *  1. Mean ambient luminance (dark-room screen warning)
 *  2. Upper-frame foreground/skin-cluster silhouette centroid & width ratio
 * Baseline calibration persists ONLY 3 floats: { baselineWidthRatio, baselineCenterY, calibratedAt }.
 */

export const DARK_ROOM_LUMA_THRESHOLD = 42; // 0..255 scale
export const DIM_ROOM_LUMA_THRESHOLD = 72;
export const TOO_CLOSE_RATIO_MULTIPLIER = 1.25;
export const TOO_CLOSE_ABSOLUTE_RATIO = 0.60;
export const SLOUCH_DELTA_Y_THRESHOLD = 0.08; // positive Y = lower in frame
export const MIN_SUBJECT_COVERAGE = 0.025;
export const POSTURE_DISCLAIMER = 'Local heuristic calibration estimate — not medical advice.';

function validateRgbaFrame(rgba, width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 8 || height < 8) {
    throw new RangeError('Frame dimensions must be integers >= 8x8.');
  }
  const expectedLen = width * height * 4;
  if (!(rgba instanceof Uint8ClampedArray || rgba instanceof Uint8Array) || rgba.length < expectedLen) {
    throw new TypeError(`RGBA buffer must be Uint8ClampedArray/Uint8Array with at least ${expectedLen} bytes.`);
  }
}

/**
 * Computes ITU-R BT.709 mean ambient luminance from an RGBA buffer.
 * @param {Uint8ClampedArray | Uint8Array} rgba
 * @param {number} width
 * @param {number} height
 */
export function computeMeanLuminance(rgba, width, height) {
  validateRgbaFrame(rgba, width, height);
  const pixelCount = width * height;
  let sum = 0;
  for (let i = 0; i < pixelCount * 4; i += 4) {
    sum += 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
  }
  const meanLuminance255 = Number((sum / pixelCount).toFixed(2));
  const meanLuminance01 = Number((meanLuminance255 / 255).toFixed(4));
  const isDarkRoom = meanLuminance255 < DARK_ROOM_LUMA_THRESHOLD;
  const darknessLevel = isDarkRoom
    ? 'dark'
    : meanLuminance255 < DIM_ROOM_LUMA_THRESHOLD
      ? 'dim'
      : 'ok';

  return { meanLuminance255, meanLuminance01, isDarkRoom, darknessLevel };
}

/**
 * Checks broad YCbCr skin-tone likelihood across diverse skin tones under varied indoor lighting.
 */
function isSkinClusterPixel(r, g, b) {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return y > 40 && cb >= 75 && cb <= 130 && cr >= 130 && cr <= 178;
}

/**
 * Estimates average outer-border RGB color as a rough background reference.
 */
function estimateBackgroundColor(rgba, width, height) {
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let count = 0;
  const sideBand = Math.max(1, Math.floor(width * 0.1));
  const upperRows = Math.max(2, Math.floor(height * 0.45));

  for (let y = 0; y < upperRows; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (x < sideBand || x >= width - sideBand || y < 2) {
        const idx = (y * width + x) * 4;
        rSum += rgba[idx];
        gSum += rgba[idx + 1];
        bSum += rgba[idx + 2];
        count += 1;
      }
    }
  }
  if (count === 0) return { r: 128, g: 128, b: 128 };
  return { r: rSum / count, g: gSum / count, b: bSum / count };
}

/**
 * Computes upper-frame foreground/skin-cluster silhouette centroid & horizontal width ratio.
 * Returns strictly scalar summary metrics — zero pixel arrays or image buffers.
 * @param {Uint8ClampedArray | Uint8Array} rgba
 * @param {number} width
 * @param {number} height
 */
export function extractUpperSilhouette(rgba, width, height) {
  validateRgbaFrame(rgba, width, height);
  const bg = estimateBackgroundColor(rgba, width, height);
  const roiHeight = Math.max(4, Math.floor(height * 0.78));
  const totalRoiPixels = width * roiHeight;

  let skinCount = 0;
  let skinSumX = 0;
  let skinSumY = 0;
  let skinSumX2 = 0;
  let skinMinX = width;
  let skinMaxX = -1;

  let fgCount = 0;
  let fgSumX = 0;
  let fgSumY = 0;
  let fgSumX2 = 0;
  let fgMinX = width;
  let fgMaxX = -1;

  const fgThreshold = 34; // Euclidean RGB distance from estimated wall background

  for (let y = 0; y < roiHeight; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];

      const dr = r - bg.r;
      const dg = g - bg.g;
      const db = b - bg.b;
      const dist = Math.sqrt(dr * dr + dg * dg + db * db);

      if (dist >= fgThreshold) {
        fgCount += 1;
        fgSumX += x;
        fgSumY += y;
        fgSumX2 += x * x;
        if (x < fgMinX) fgMinX = x;
        if (x > fgMaxX) fgMaxX = x;
      }

      if (isSkinClusterPixel(r, g, b)) {
        skinCount += 1;
        skinSumX += x;
        skinSumY += y;
        skinSumX2 += x * x;
        if (x < skinMinX) skinMinX = x;
        if (x > skinMaxX) skinMaxX = x;
      }
    }
  }

  // Prefer foreground contrast silhouette (lighting/skin-tone independent) when clear,
  // blending with skin cluster when foreground contrast is low (e.g., matching wall tone).
  const fgCoverage = fgCount / totalRoiPixels;
  const skinCoverage = skinCount / totalRoiPixels;
  const useForeground = fgCoverage >= MIN_SUBJECT_COVERAGE && fgCoverage <= 0.85;
  const useSkin = !useForeground && skinCoverage >= MIN_SUBJECT_COVERAGE && skinCoverage <= 0.75;

  if (!useForeground && !useSkin) {
    return {
      detected: false,
      method: 'none',
      centerX: 0.5,
      centerY: 0.5,
      widthRatio: 0,
      coverage: Number(Math.max(fgCoverage, skinCoverage).toFixed(4)),
      confidence: 0
    };
  }

  const count = useForeground ? fgCount : skinCount;
  const sumX = useForeground ? fgSumX : skinSumX;
  const sumY = useForeground ? fgSumY : skinSumY;
  const sumX2 = useForeground ? fgSumX2 : skinSumX2;
  const minX = useForeground ? fgMinX : skinMinX;
  const maxX = useForeground ? fgMaxX : skinMaxX;
  const coverage = useForeground ? fgCoverage : skinCoverage;

  const meanX = sumX / count;
  const meanY = sumY / count;
  const varianceX = Math.max(0, sumX2 / count - meanX * meanX);
  const stdWidthRatio = (Math.sqrt(varianceX) * 4) / width;
  const spanWidthRatio = (maxX - minX + 1) / width;
  // Blend bounding span and spread to resist single outlier background speckles.
  const widthRatio = Math.min(1, Math.max(0, 0.55 * spanWidthRatio + 0.45 * stdWidthRatio));

  return {
    detected: true,
    method: useForeground ? 'foreground_contrast' : 'skin_cluster',
    centerX: Number((meanX / width).toFixed(4)),
    centerY: Number((meanY / height).toFixed(4)),
    widthRatio: Number(widthRatio.toFixed(4)),
    coverage: Number(coverage.toFixed(4)),
    confidence: Number(Math.min(1, coverage / 0.18).toFixed(3))
  };
}

/**
 * Validates that a baseline calibration object contains strictly the 3 allowed numeric fields.
 * @param {unknown} baseline
 * @returns {boolean}
 */
export function isValidBaseline(baseline) {
  if (!baseline || typeof baseline !== 'object' || Array.isArray(baseline)) return false;
  const keys = Object.keys(baseline);
  if (keys.length !== 3) return false;
  if (
    !('baselineWidthRatio' in baseline) ||
    !('baselineCenterY' in baseline) ||
    !('calibratedAt' in baseline)
  ) {
    return false;
  }
  const { baselineWidthRatio, baselineCenterY, calibratedAt } = baseline;
  return (
    typeof baselineWidthRatio === 'number' &&
    Number.isFinite(baselineWidthRatio) &&
    baselineWidthRatio > 0.05 &&
    baselineWidthRatio <= 1 &&
    typeof baselineCenterY === 'number' &&
    Number.isFinite(baselineCenterY) &&
    baselineCenterY >= 0 &&
    baselineCenterY <= 1 &&
    typeof calibratedAt === 'number' &&
    Number.isFinite(calibratedAt) &&
    calibratedAt > 0
  );
}

/**
 * Produces strictly 3 numeric calibration floats (zero image data!).
 * @param {{ detected?: boolean, widthRatio?: number, centerY?: number }} silhouette
 * @param {number} [nowMs=Date.now()]
 * @returns {{ baselineWidthRatio: number, baselineCenterY: number, calibratedAt: number }}
 */
export function calibrateBaseline(silhouette, nowMs = Date.now()) {
  if (!silhouette || !silhouette.detected) {
    throw new RangeError('No clear upper-frame subject detected. Sit centered in good light and retry.');
  }
  const baselineWidthRatio = Number(Math.max(0.08, Math.min(0.95, silhouette.widthRatio)).toFixed(4));
  const baselineCenterY = Number(Math.max(0.05, Math.min(0.95, silhouette.centerY)).toFixed(4));
  const calibratedAt = Math.round(Number.isFinite(nowMs) ? nowMs : Date.now());
  return {
    baselineWidthRatio,
    baselineCenterY,
    calibratedAt
  };
}

/**
 * Evaluates a single RGBA frame for dark-room screen warning and slouch/distance warnings.
 * Returns strictly scalar results and text cues — zero image bytes.
 *
 * @param {Uint8ClampedArray | Uint8Array} rgba
 * @param {number} width
 * @param {number} height
 * @param {{ baselineWidthRatio: number, baselineCenterY: number, calibratedAt: number } | null} [baseline=null]
 * @param {number} [nowMs=Date.now()]
 */
export function evaluatePostureCheck(rgba, width, height, baseline = null, nowMs = Date.now()) {
  const luma = computeMeanLuminance(rgba, width, height);
  const silhouette = extractUpperSilhouette(rgba, width, height);
  const validBase = isValidBaseline(baseline) ? baseline : null;

  const warnings = [];
  if (luma.isDarkRoom) {
    warnings.push('dark_room');
  }

  let deltaWidthPct = null;
  let deltaCenterY = null;

  if (silhouette.detected) {
    if (validBase) {
      deltaWidthPct = Number(
        (((silhouette.widthRatio - validBase.baselineWidthRatio) / validBase.baselineWidthRatio) * 100).toFixed(1)
      );
      deltaCenterY = Number((silhouette.centerY - validBase.baselineCenterY).toFixed(4));

      if (silhouette.widthRatio > validBase.baselineWidthRatio * TOO_CLOSE_RATIO_MULTIPLIER) {
        warnings.push('too_close');
      }
      if (deltaCenterY > SLOUCH_DELTA_Y_THRESHOLD) {
        warnings.push('slouching');
      }
    } else if (silhouette.widthRatio > TOO_CLOSE_ABSOLUTE_RATIO) {
      warnings.push('too_close');
    }
  }

  const status = !silhouette.detected && !luma.isDarkRoom
    ? 'no_subject'
    : warnings.length > 0
      ? 'warning'
      : 'ok';

  return {
    status,
    meanLuminance255: luma.meanLuminance255,
    meanLuminance01: luma.meanLuminance01,
    isDarkRoom: luma.isDarkRoom,
    darknessLevel: luma.darknessLevel,
    widthRatio: silhouette.widthRatio,
    centerY: silhouette.centerY,
    deltaWidthPct,
    deltaCenterY,
    confidence: silhouette.confidence,
    warnings,
    disclaimer: POSTURE_DISCLAIMER,
    checkedAt: Math.round(Number.isFinite(nowMs) ? nowMs : Date.now())
  };
}

export interface EyeLandmark {
  x: number;
  y: number;
}

export interface EyeAspectRatios {
  left: number;
  right: number;
}

const EYE_LANDMARK_PAIRS = {
  leftVertical: [[386, 374], [385, 380]],
  leftHorizontal: [362, 263],
  rightVertical: [[159, 145], [160, 144]],
  rightHorizontal: [33, 133],
} as const;

const MIN_EYE_WIDTH = 1e-6;

function distance(first: EyeLandmark, second: EyeLandmark): number {
  return Math.hypot(first.x - second.x, first.y - second.y);
}

function isValidLandmark(value: unknown): value is EyeLandmark {
  if (!value || typeof value !== 'object') return false;
  const landmark = value as EyeLandmark;
  return Number.isFinite(landmark.x) && Number.isFinite(landmark.y);
}

export function calculateEyeAspectRatios(
  landmarks: readonly EyeLandmark[] | undefined,
): EyeAspectRatios | null {
  if (!landmarks) return null;

  const indexes = [
    ...EYE_LANDMARK_PAIRS.leftVertical.flat(),
    ...EYE_LANDMARK_PAIRS.leftHorizontal,
    ...EYE_LANDMARK_PAIRS.rightVertical.flat(),
    ...EYE_LANDMARK_PAIRS.rightHorizontal,
  ];
  if (indexes.some((index) => !isValidLandmark(landmarks[index]))) return null;

  const point = (index: number) => landmarks[index];
  const leftWidth = distance(point(362), point(263));
  const rightWidth = distance(point(33), point(133));
  if (leftWidth < MIN_EYE_WIDTH || rightWidth < MIN_EYE_WIDTH) return null;

  const left = (
    distance(point(386), point(374)) + distance(point(385), point(380))
  ) / (2 * leftWidth);
  const right = (
    distance(point(159), point(145)) + distance(point(160), point(144))
  ) / (2 * rightWidth);

  return Number.isFinite(left) && Number.isFinite(right) ? { left, right } : null;
}

export function pushMovingAverage(
  samples: number[],
  value: number,
  windowSize = 3,
): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError('Eye aspect ratio must be a finite, non-negative number.');
  }
  if (!Number.isInteger(windowSize) || windowSize < 1) {
    throw new RangeError('Moving-average window size must be a positive integer.');
  }

  samples.push(value);
  if (samples.length > windowSize) samples.splice(0, samples.length - windowSize);
  return samples.reduce((sum, sample) => sum + sample, 0) / samples.length;
}

export function updateAdaptiveBaseline(
  baseline: number,
  ear: number,
  wasOpen: boolean,
): number {
  if (!Number.isFinite(ear) || ear < 0 || !Number.isFinite(baseline) || baseline < 0) {
    throw new RangeError('Baseline and eye aspect ratio must be finite, non-negative numbers.');
  }
  if (baseline === 0) return ear;
  if (ear > baseline) return baseline * 0.9 + ear * 0.1;
  if (wasOpen) return baseline * 0.997 + ear * 0.003;
  return baseline;
}

export function isEyeClosed(ear: number, baseline: number, wasOpen: boolean): boolean {
  const ratio = wasOpen ? 0.68 : 0.8;
  return ear < baseline * ratio;
}

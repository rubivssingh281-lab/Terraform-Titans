import blinkModelWeights from '../data/blink_model_weights.json';

export type BlinkState = 'OPEN' | 'BLINK' | 'WINK';

export interface BlinkPrediction {
  state: BlinkState;
  confidence: number;
  probabilities: Record<BlinkState, number>;
}

interface BlinkModelWeights {
  w1: number[][];
  b1: number[];
  w2: number[][];
  b2: number[];
  classes: string[];
}

const model: BlinkModelWeights = blinkModelWeights;
const DEFAULT_THRESHOLD = 0.18;
const MODEL_REFERENCE_THRESHOLD = 0.185;

function isBlinkState(value: string): value is BlinkState {
  return value === 'OPEN' || value === 'BLINK' || value === 'WINK';
}

function getCalibrationThreshold(savedThreshold: string | null): number {
  const parsed = savedThreshold === null ? Number.NaN : Number(savedThreshold);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_THRESHOLD;
  return Math.min(0.5, Math.max(0.05, parsed));
}

export function predictBlink(
  leftEAR: number,
  rightEAR: number,
  savedThreshold: string | null,
): BlinkPrediction {
  if (!Number.isFinite(leftEAR) || leftEAR < 0 || !Number.isFinite(rightEAR) || rightEAR < 0) {
    throw new RangeError('Eye aspect ratios must be finite, non-negative numbers.');
  }

  const calibrationThreshold = getCalibrationThreshold(savedThreshold);
  const scaleFactor = MODEL_REFERENCE_THRESHOLD / calibrationThreshold;
  const inputs = [leftEAR * scaleFactor, rightEAR * scaleFactor];
  const hidden = model.w1.map((weights, row) => {
    const activation = model.b1[row] + weights.reduce(
      (sum, weight, column) => sum + weight * inputs[column],
      0,
    );
    return Math.max(0, activation);
  });
  const logits = model.w2.map((weights, row) => (
    model.b2[row] + weights.reduce(
      (sum, weight, column) => sum + weight * hidden[column],
      0,
    )
  ));
  const maxLogit = Math.max(...logits);
  const exponentials = logits.map((logit) => Math.exp(logit - maxLogit));
  const total = exponentials.reduce((sum, value) => sum + value, 0);
  const probabilities = exponentials.map((value) => value / total);

  const mappedProbabilities: Record<BlinkState, number> = {
    OPEN: 0,
    BLINK: 0,
    WINK: 0,
  };
  let state: BlinkState | undefined;
  let confidence = -1;

  model.classes.forEach((label, index) => {
    if (!isBlinkState(label)) {
      throw new Error(`Unsupported blink model class: ${label}`);
    }
    mappedProbabilities[label] = probabilities[index];
    if (probabilities[index] > confidence) {
      state = label;
      confidence = probabilities[index];
    }
  });

  if (!state || model.classes.length !== probabilities.length) {
    throw new Error('Blink model output does not match its class labels.');
  }

  return { state, confidence, probabilities: mappedProbabilities };
}

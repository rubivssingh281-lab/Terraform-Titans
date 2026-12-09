import morseModelWeights from '../data/morse_model_weights.json';

export type TapClass = 'DOT' | 'DASH';

export interface TapPrediction {
  class: TapClass;
  confidence: number;
  probabilities: Record<TapClass, number>;
}

interface MorseModelWeights {
  w1: number[][];
  b1: number[];
  w2: number[][];
  b2: number[];
  maxDuration: number;
  classes: string[];
}

const model: MorseModelWeights = morseModelWeights;

export function predictMorseTap(durationMs: number): TapPrediction {
  if (!Number.isFinite(durationMs)) {
    throw new RangeError('Tap duration must be a finite number.');
  }
  if (!Number.isFinite(model.maxDuration) || model.maxDuration <= 0) {
    throw new Error('Morse tap model has an invalid maximum duration.');
  }

  const normalizedDuration = Math.min(model.maxDuration, Math.max(0, durationMs)) / model.maxDuration;
  const hidden = model.w1.map((weights, row) => (
    Math.max(0, model.b1[row] + weights[0] * normalizedDuration)
  ));
  const logits = model.w2.map((weights, row) => (
    model.b2[row] + weights.reduce((sum, weight, column) => sum + weight * hidden[column], 0)
  ));

  if (model.classes.length !== logits.length) {
    throw new Error('Morse tap model output does not match its class labels.');
  }

  const maxLogit = Math.max(...logits);
  const exponentials = logits.map((logit) => Math.exp(logit - maxLogit));
  const total = exponentials.reduce((sum, value) => sum + value, 0);
  const probabilities = exponentials.map((value) => value / total);
  const result: Record<TapClass, number> = { DOT: 0, DASH: 0 };
  let predictedClass: TapClass | undefined;
  let confidence = -1;

  model.classes.forEach((label, index) => {
    if (label !== 'DOT' && label !== 'DASH') {
      throw new Error(`Unsupported Morse tap model class: ${label}`);
    }
    result[label] = probabilities[index];
    if (probabilities[index] > confidence) {
      predictedClass = label;
      confidence = probabilities[index];
    }
  });

  if (!predictedClass) {
    throw new Error('Morse tap model did not return a supported class.');
  }

  return { class: predictedClass, confidence, probabilities: result };
}

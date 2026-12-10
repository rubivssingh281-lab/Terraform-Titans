import type { QuickPhrase } from '../types';

function isQuickPhrase(value: unknown): value is QuickPhrase {
  if (!value || typeof value !== 'object') return false;

  const phrase = value as Record<string, unknown>;
  return typeof phrase.id === 'string'
    && phrase.id.trim().length > 0
    && typeof phrase.label === 'string'
    && phrase.label.trim().length > 0
    && typeof phrase.morse === 'string'
    && phrase.morse.trim().length > 0
    && (phrase.category === undefined || typeof phrase.category === 'string');
}

export function parseQuickPhrasePayload(payload: unknown): QuickPhrase[] {
  if (!Array.isArray(payload)) {
    throw new TypeError('Quick phrase response must be an array.');
  }

  return payload
    .filter(isQuickPhrase)
    .map(({ id, label, morse, category }) => ({
      id: id.trim(),
      label: label.trim(),
      morse: morse.trim(),
      ...(typeof category === 'string' && category.trim()
        ? { category: category.trim() }
        : {}),
    }));
}

export async function fetchQuickPhrases(
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<QuickPhrase[]> {
  const response = await fetcher('/api/quick-phrases', { signal });
  if (!response.ok) {
    throw new Error(`Quick phrase request failed with HTTP ${response.status}.`);
  }

  return parseQuickPhrasePayload(await response.json());
}

export function appendQuickPhraseText(currentText: string, phraseLabel: string): string {
  const phrase = phraseLabel.trim().toUpperCase();
  const existingText = currentText.trimEnd();
  if (!phrase) return existingText;
  return existingText ? `${existingText} ${phrase}` : phrase;
}

export interface AiCompletionRequest {
  text: string;
  mode: 'blink' | 'sign' | 'tts' | 'morse';
  context?: string;
}

export interface AiCompletionResult {
  expanded: string;
  suggestions: string[];
  fallback?: boolean;
}

export function parseAiCompletionResponse(payload: unknown): AiCompletionResult {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new TypeError('AI completion response must be a JSON object.');
  }

  const record = payload as Record<string, unknown>;
  const expanded = typeof record.expanded === 'string' ? record.expanded.trim() : '';
  const suggestions = Array.isArray(record.suggestions)
    ? record.suggestions
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean)
    : [];

  return {
    expanded,
    suggestions,
    ...(record.fallback === true ? { fallback: true } : {}),
  };
}

export async function requestAiCompletion(
  request: AiCompletionRequest,
  fetcher: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<AiCompletionResult> {
  const response = await fetcher('/api/ai/complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
    signal,
  });

  if (!response.ok) {
    throw new Error(`AI completion request failed with HTTP ${response.status}.`);
  }

  return parseAiCompletionResponse(await response.json());
}

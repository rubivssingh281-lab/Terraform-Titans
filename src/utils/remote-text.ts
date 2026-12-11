export interface RemoteTextState {
  accumulatedText: string;
  spelledWord: string;
  morseBuffer: string;
}

export type RemoteTextAction =
  | { type: 'morse'; value: string }
  | { type: 'char'; value: string }
  | { type: 'word'; value: string }
  | { type: 'phrase'; value: string }
  | { type: 'clear' }
  | { type: 'backspace' };

export const initialRemoteTextState: RemoteTextState = {
  accumulatedText: '',
  spelledWord: '',
  morseBuffer: '',
};

function appendText(current: string, addition: string): string {
  const cleanCurrent = current.trimEnd();
  const cleanAddition = addition.trim();
  if (!cleanAddition) return cleanCurrent;
  return cleanCurrent ? `${cleanCurrent} ${cleanAddition}` : cleanAddition;
}

export function remoteTextReducer(
  state: RemoteTextState,
  action: RemoteTextAction,
): RemoteTextState {
  switch (action.type) {
    case 'morse':
      return { ...state, morseBuffer: action.value };
    case 'char':
      if (action.value === ' ') {
        return {
          accumulatedText: appendText(state.accumulatedText, state.spelledWord),
          spelledWord: '',
          morseBuffer: '',
        };
      }
      return { ...state, spelledWord: state.spelledWord + action.value };
    case 'word':
    case 'phrase':
      return {
        accumulatedText: appendText(
          appendText(state.accumulatedText, state.spelledWord),
          action.value,
        ),
        spelledWord: '',
        morseBuffer: '',
      };
    case 'clear':
      return initialRemoteTextState;
    case 'backspace':
      if (state.spelledWord) {
        return {
          ...state,
          spelledWord: Array.from(state.spelledWord).slice(0, -1).join(''),
        };
      }
      return {
        ...state,
        accumulatedText: Array.from(state.accumulatedText).slice(0, -1).join(''),
      };
  }
}

export function getRemoteText(state: RemoteTextState): string {
  return [state.accumulatedText, state.spelledWord].filter(Boolean).join(' ').trim();
}

// Acumula lo que va diciendo el servidor de dictado en un texto único. Módulo PURO: cada mensaje produce un estado nuevo.
import type { VoiceMessage } from './voiceProtocol';

export interface TranscriptState {
  // Frases ya cerradas por un `TranscriptEndpoint`.
  readonly committed: readonly string[];
  // Texto confirmado de la frase en curso.
  readonly current: string;
  // Parcial todavía sin confirmar.
  readonly interim: string;
}

export function emptyTranscript(): TranscriptState {
  return { committed: [], current: '', interim: '' };
}

const joinWords = (parts: readonly string[]): string => parts.filter((part) => part !== '').join(' ');

export function textOf(state: TranscriptState): string {
  return joinWords([...state.committed, state.current]);
}

// Con el parcial pendiente: si se para antes del último `TranscriptText`, lo dicho hasta entonces no se pierde.
export function finalTextOf(state: TranscriptState): string {
  return joinWords([textOf(state), state.interim]);
}

// El servidor manda el texto ACUMULADO de la frase (medido dentro de una frase): un `TranscriptText` sustituye al anterior.
// Si además repite lo ya confirmado de frases anteriores, también se sustituye: así nada sale duplicado. Una frase nueva
// que empezara exactamente con todo lo confirmado se confundiría con esto; es un caso raro y el coste es perder la repetición.
function withText(state: TranscriptState, data: string): TranscriptState {
  const confirmed = joinWords(state.committed);
  const repeatsConfirmed = confirmed !== '' && data.startsWith(confirmed);
  return { committed: repeatsConfirmed ? [] : state.committed, current: data, interim: '' };
}

function withEndpoint(state: TranscriptState): TranscriptState {
  if (state.current === '') return state;
  return { ...state, committed: [...state.committed, state.current], current: '' };
}

export function mergeTranscript(state: TranscriptState, message: VoiceMessage): TranscriptState {
  switch (message.type) {
    case 'TranscriptInterim':
      return { ...state, interim: message.data };
    case 'TranscriptText':
      return withText(state, message.data);
    case 'TranscriptEndpoint':
      return withEndpoint(state);
    default:
      return state;
  }
}

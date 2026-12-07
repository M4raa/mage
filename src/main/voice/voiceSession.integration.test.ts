// Integración con red de verdad en 127.0.0.1: la sesión de voz con el `WebSocket` global de Node contra el servidor falso.
import { afterEach, describe, expect, it } from 'vitest';
import { sanitizeKeyterms, voiceHeaders, voiceStreamUrl } from './voiceProtocol';
import { VoiceSession, type VoiceSessionEvent } from './voiceSession';
import { createNodeVoiceSocket } from './voiceWebSocket';

// Los scripts del repo son .mjs sin tipos: se cargan por ruta y se les da la forma que este test usa.
const FAKE_SERVER = new URL('../../../scripts/fake-voice-server.mjs', import.meta.url).href;
const PROFILE_SEED = new URL('../../../scripts/lib/profileSeed.mjs', import.meta.url).href;
const { startFakeVoiceServer } = (await import(/* @vite-ignore */ FAKE_SERVER)) as { startFakeVoiceServer: (options?: { scenario?: string }) => Promise<unknown> };
const { TEST_ACCOUNT_TOKEN } = (await import(/* @vite-ignore */ PROFILE_SEED)) as { TEST_ACCOUNT_TOKEN: string };

interface FakeVoice {
  readonly url: string;
  readonly connections: { query: string; headerNames: string[]; hasBearerTestToken: boolean; userAgent: string | null; keyterms: string | null; audioBytes: number; keepAlives: number; closeStream: boolean; closeCode: number | null }[];
  readonly close: () => Promise<void>;
}

const PHRASE = 'Hola Mage, esto es una prueba de dictado por voz.';
const CHUNK_BYTES = 3200;
const realTimers = { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (handle: unknown) => clearTimeout(handle as NodeJS.Timeout) };
// Medido: con un upgrade rechazado, el WebSocket de undici 6 (Node 22) dispara `error` pero nunca `close` y se queda en
// CONNECTING; el de undici 7 (Node 24, el del main de Electron) dispara `error` y `close` 1006. En un runtime que no es el
// del producto, la prueba del rechazo no dice nada de Mage y se salta.
const FIRST_UNDICI_MAJOR_CLOSING_FAILED_HANDSHAKE = 7;
const runtimeClosesFailedHandshake = Number(process.versions.undici?.split('.')[0] ?? 0) >= FIRST_UNDICI_MAJOR_CLOSING_FAILED_HANDSHAKE;

let fake: FakeVoice | null = null;
afterEach(async () => {
  await fake?.close();
  fake = null;
});

async function waitFor(events: VoiceSessionEvent[], kind: VoiceSessionEvent['kind'], ms = 5000): Promise<void> {
  const started = Date.now();
  while (!events.some((e) => e.kind === kind)) {
    if (Date.now() - started > ms) throw new Error(`no llegó el evento ${kind}; eventos: ${events.map((e) => e.kind).join(',')}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('VoiceSession contra el servidor falso', () => {
  it('voiceSession_contraServidorFalso_transcribeYCierra1000', async () => {
    fake = (await startFakeVoiceServer()) as FakeVoice;
    const events: VoiceSessionEvent[] = [];
    const session = new VoiceSession(
      { createSocket: createNodeVoiceSocket, timers: realTimers, emit: (event) => events.push(event), log: () => undefined },
      {
        url: voiceStreamUrl(fake.url, 'es'),
        headers: voiceHeaders({ token: TEST_ACCOUNT_TOKEN, cliVersion: '9.9.9', keyterms: sanitizeKeyterms(['mi-proyecto']) }),
      },
    );
    session.start();
    // Audio antes de que abra el socket: se guarda y se envía al abrir.
    session.sendAudio(new Uint8Array(CHUNK_BYTES));
    session.sendAudio(new Uint8Array(CHUNK_BYTES));
    await waitFor(events, 'transcript');
    session.sendAudio(new Uint8Array(CHUNK_BYTES));
    session.stop();
    await waitFor(events, 'done');

    expect(events.at(-1)).toEqual({ kind: 'done', text: PHRASE });
    expect(events.filter((e) => e.kind === 'error')).toEqual([]);
    const [connection] = fake.connections;
    expect(fake.connections).toHaveLength(1);
    expect(connection?.query).toBe(voiceStreamUrl(fake.url, 'es').split('?')[1]);
    expect(connection?.hasBearerTestToken).toBe(true);
    expect(connection?.userAgent).toBe('claude-code/9.9.9');
    expect(connection?.keyterms).toBe('mi-proyecto');
    expect(connection?.headerNames).not.toContain('x-app');
    expect(connection?.headerNames).not.toContain('anthropic-client-platform');
    expect(connection?.audioBytes).toBe(3 * CHUNK_BYTES);
    expect(connection?.keepAlives).toBe(1);
    expect(connection?.closeStream).toBe(true);
    expect(session.state).toBe('closed');
  });

  it('voiceSession_servidorQueCaeAMediaFrase_errorDropped', async () => {
    fake = (await startFakeVoiceServer({ scenario: 'drop' })) as FakeVoice;
    const events: VoiceSessionEvent[] = [];
    const session = new VoiceSession(
      { createSocket: createNodeVoiceSocket, timers: realTimers, emit: (event) => events.push(event), log: () => undefined },
      { url: voiceStreamUrl(fake.url, 'es'), headers: voiceHeaders({ token: TEST_ACCOUNT_TOKEN, cliVersion: '9.9.9', keyterms: '' }) },
    );
    session.start();
    for (let i = 0; i < 4; i++) session.sendAudio(new Uint8Array(CHUNK_BYTES));
    await waitFor(events, 'error');
    expect(events.at(-1)).toEqual({ kind: 'error', key: 'voice.errors.dropped', params: { code: 1011 }, beforeOpen: false });
  });

  it.runIf(runtimeClosesFailedHandshake)('voiceSession_upgradeRechazado_errorDroppedAntesDeAbrir', async () => {
    fake = (await startFakeVoiceServer({ scenario: 'policy403' })) as FakeVoice;
    const events: VoiceSessionEvent[] = [];
    const session = new VoiceSession(
      { createSocket: createNodeVoiceSocket, timers: realTimers, emit: (event) => events.push(event), log: () => undefined },
      { url: voiceStreamUrl(fake.url, 'es'), headers: voiceHeaders({ token: TEST_ACCOUNT_TOKEN, cliVersion: '9.9.9', keyterms: '' }) },
    );
    session.start();
    await waitFor(events, 'error');
    expect(events).toEqual([{ kind: 'error', key: 'voice.errors.dropped', params: { code: 1006 }, beforeOpen: true }]);
  });
});

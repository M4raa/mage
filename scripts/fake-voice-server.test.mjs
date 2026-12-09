import { connect as netConnect } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { FAKE_VOICE_PHRASE, startFakeVoiceServer } from './fake-voice-server.mjs';
import { TEST_ACCOUNT_TOKEN } from './lib/profileSeed.mjs';

const STREAM_PATH = '/api/ws/speech_to_text/voice_stream';
const CHUNK = 3200;

let fake = null;
afterEach(async () => {
  await fake?.close();
  fake = null;
});

const goodHeaders = { Authorization: `Bearer ${TEST_ACCOUNT_TOKEN}`, 'User-Agent': 'claude-code/9.9.9' };

// Abre un WebSocket y recoge lo que pasa: mensajes de texto, si abrió y cómo cerró.
function connect(url, headers, query = 'language=es') {
  const events = { opened: false, messages: [], close: null, errored: false };
  const socket = new WebSocket(`${url}${STREAM_PATH}?${query}`, { headers });
  socket.binaryType = 'arraybuffer';
  const closed = new Promise((resolve) => {
    socket.addEventListener('open', () => (events.opened = true));
    socket.addEventListener('message', (e) => events.messages.push(JSON.parse(e.data)));
    socket.addEventListener('error', () => (events.errored = true));
    socket.addEventListener('close', (e) => {
      events.close = e.code;
      resolve();
    });
  });
  const opened = new Promise((resolve) => {
    socket.addEventListener('open', resolve);
    socket.addEventListener('close', resolve);
  });
  // Un upgrade rechazado se espera por el `error`: el WebSocket de Node 22 lo dispara pero nunca llega al `close`.
  const refused = new Promise((resolve) => {
    socket.addEventListener('error', resolve);
    socket.addEventListener('close', resolve);
  });
  return { socket, events, closed, opened, refused };
}

const waitUntil = async (predicate, ms = 3000) => {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > ms) throw new Error('no llegó lo esperado a tiempo');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

describe('servidor de voz falso', () => {
  it('fakeVoiceServer_handshakeYGuion', async () => {
    fake = await startFakeVoiceServer();
    const { socket, events, closed, opened } = connect(fake.url, { ...goodHeaders, 'x-config-keyterms': 'Mage' });
    await opened;
    expect(events.opened).toBe(true);
    socket.send('{"type":"KeepAlive"}');
    socket.send(new Uint8Array(CHUNK));
    socket.send(new Uint8Array(CHUNK));
    await waitUntil(() => events.messages.length >= 2);
    expect(events.messages).toEqual([
      { type: 'TranscriptInterim', data: 'Hola' },
      { type: 'TranscriptInterim', data: 'Hola Mage,' },
    ]);
    socket.send('{"type":"CloseStream"}');
    await closed;
    expect(events.messages.slice(2)).toEqual([{ type: 'TranscriptText', data: FAKE_VOICE_PHRASE }, { type: 'TranscriptEndpoint' }]);
    expect(events.close).toBe(1000);
    expect(fake.connections).toHaveLength(1);
    expect(fake.connections[0]).toMatchObject({
      query: 'language=es',
      hasBearerTestToken: true,
      userAgent: 'claude-code/9.9.9',
      keyterms: 'Mage',
      audioBytes: 2 * CHUNK,
      keepAlives: 1,
      closeStream: true,
    });
    expect(fake.connections[0].headerNames).not.toContain('x-app');
  });

  it('fakeVoiceServer_clienteCortaConReset_loAnotaYSigueSirviendo', async () => {
    fake = await startFakeVoiceServer();
    const { port } = new URL(fake.url);
    const raw = netConnect(Number(port), '127.0.0.1');
    await new Promise((resolve) => raw.once('connect', resolve));
    raw.write([
      `GET ${STREAM_PATH}?language=es HTTP/1.1`, `Host: 127.0.0.1:${port}`, 'Upgrade: websocket', 'Connection: Upgrade',
      'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version: 13', `Authorization: ${goodHeaders.Authorization}`, '', '',
    ].join('\r\n'));
    await new Promise((resolve) => raw.once('data', resolve));

    raw.resetAndDestroy();
    await waitUntil(() => fake.connections[0]?.socketError !== null);

    expect(fake.connections[0].socketError).toBe('ECONNRESET');
    const { events, opened } = connect(fake.url, goodHeaders);
    await opened;
    expect(events.opened).toBe(true);
  });

  it('fakeVoiceServer_tramasLargas_seLeenCompletas', async () => {
    fake = await startFakeVoiceServer();
    const { socket, events, closed, opened } = connect(fake.url, goodHeaders);
    await opened;
    socket.send(new Uint8Array(70_000));
    socket.send('{"type":"CloseStream"}');
    await closed;
    expect(fake.connections[0].audioBytes).toBe(70_000);
    expect(events.messages.at(-1)).toEqual({ type: 'TranscriptEndpoint' });
  });

  it('fakeVoiceServer_elRegistroNuncaGuardaElToken', async () => {
    fake = await startFakeVoiceServer();
    const { socket, closed, opened } = connect(fake.url, goodHeaders);
    await opened;
    socket.send('{"type":"CloseStream"}');
    await closed;
    expect(JSON.stringify(fake.connections)).not.toContain(TEST_ACCOUNT_TOKEN);
  });

  it('fakeVoiceServer_drop_cierraCon1011AMediaFrase', async () => {
    fake = await startFakeVoiceServer({ scenario: 'drop' });
    const { socket, events, closed, opened } = connect(fake.url, goodHeaders);
    await opened;
    socket.send(new Uint8Array(CHUNK * 4));
    await closed;
    expect(events.close).toBe(1011);
    expect(events.messages).toHaveLength(2);
  });

  it('fakeVoiceServer_dropOnStop_cierraCon1011AlPararSinTextoFinal', async () => {
    fake = await startFakeVoiceServer({ scenario: 'dropOnStop' });
    const { socket, events, closed, opened } = connect(fake.url, goodHeaders);
    await opened;
    socket.send(new Uint8Array(CHUNK * 2));
    await waitUntil(() => events.messages.length >= 2);
    socket.send('{"type":"CloseStream"}');
    await closed;
    expect(events.close).toBe(1011);
    expect(events.messages).toEqual([
      { type: 'TranscriptInterim', data: 'Hola' },
      { type: 'TranscriptInterim', data: 'Hola Mage,' },
    ]);
    expect(fake.connections[0].closeStream).toBe(true);
  });

  it('fakeVoiceServer_policy403_rechazaElUpgradeYElGet', async () => {
    fake = await startFakeVoiceServer({ scenario: 'policy403' });
    const { events, refused } = connect(fake.url, goodHeaders);
    await refused;
    expect(events).toMatchObject({ opened: false, errored: true });
    const plain = await fetch(`http://127.0.0.1:${fake.port}${STREAM_PATH}`, { headers: goodHeaders });
    expect(plain.status).toBe(403);
  });

  it('fakeVoiceServer_expired401_rechazaElUpgradeYElGet', async () => {
    fake = await startFakeVoiceServer({ scenario: 'expired401' });
    const { events, refused } = connect(fake.url, goodHeaders);
    await refused;
    expect(events).toMatchObject({ opened: false, errored: true });
    const plain = await fetch(`http://127.0.0.1:${fake.port}${STREAM_PATH}`, { headers: goodHeaders });
    expect(plain.status).toBe(401);
  });

  it('fakeVoiceServer_getSinUpgrade_404ConTokenY401SinEl', async () => {
    fake = await startFakeVoiceServer();
    const url = `http://127.0.0.1:${fake.port}${STREAM_PATH}`;
    expect((await fetch(url, { headers: goodHeaders })).status).toBe(404);
    expect((await fetch(url, { headers: { Authorization: 'Bearer x' } })).status).toBe(401);
  });

  it('fakeVoiceServer_postScenario_cambiaElEscenarioYRechazaLosDesconocidos', async () => {
    fake = await startFakeVoiceServer();
    const base = `http://127.0.0.1:${fake.port}`;
    const post = (scenario) => fetch(`${base}/__scenario`, { method: 'POST', body: JSON.stringify({ scenario }) });
    expect((await post('policy403')).status).toBe(200);
    expect((await fetch(`${base}${STREAM_PATH}`, { headers: goodHeaders })).status).toBe(403);
    expect((await post('inventado')).status).toBe(400);
    expect((await (await fetch(`${base}/__stats`)).json()).scenario).toBe('policy403');
  });
});

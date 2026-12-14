// Servidor FALSO del endpoint de dictado del CLI de Claude (`voice_stream`), para probar el cliente de voz de main sin
// micrófono, sin red y sin gastar una cuenta. WebSocket (RFC 6455) mínimo sobre `node:http`: handshake sin extensiones
// (así no hay compresión), tramas del cliente enmascaradas y tramas del servidor sin máscara.
//
// Guion (medido contra el endpoint real): cada 3200 B de audio recibidos (100 ms de PCM de 16 kHz) manda un
// `TranscriptInterim` con una palabra más de una frase fija; con `CloseStream` manda el `TranscriptText` final y el
// `TranscriptEndpoint` y cierra con 1000 a los 100 ms. Un GET sin upgrade a la ruta contesta 404 con el token de prueba y
// 401 sin él, como el servidor real.
//
// Escenarios (`POST /__scenario` con `{"scenario": "..."}` o `options.scenario`):
//   ok          el guion de arriba.
//   policy403   el upgrade y el GET responden 403 (organización sin voz).
//   expired401  el upgrade y el GET responden 401 (token caducado).
//   drop        cierra con 1011 a media frase.
//   dropOnStop  al recibir `CloseStream` cierra con 1011 sin mandar el texto final (se pierde el final de lo dicho).
// `GET /__stats` devuelve una entrada por conexión: query, nombres de cabeceras, `hasBearerTestToken` (booleano, NUNCA el
// valor), `userAgent`, `keyterms`, bytes de audio, número de `KeepAlive` y si llegó `CloseStream`.
//
// Uso a mano: node scripts/fake-voice-server.mjs [--scenario ok]
//             y MAGE_TEST_VOICE_URL con la URL que imprime y MAGE_TEST_HOME con una ruta absoluta de prueba, con la app sin
//             empaquetar (sin el HOME de prueba la URL se ignora y el dictado iría al servidor real).

import crypto from 'node:crypto';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { listenLoopback } from './lib/loopbackListen.mjs';
import { TEST_ACCOUNT_TOKEN } from './lib/profileSeed.mjs';

export const FAKE_VOICE_PHRASE = 'Hola Mage, esto es una prueba de dictado por voz.';
export const FAKE_VOICE_SCENARIOS = ['ok', 'policy403', 'expired401', 'drop', 'dropOnStop'];
const STREAM_PATH = '/api/ws/speech_to_text/voice_stream';
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const BYTES_PER_INTERIM = 3200;
const CLOSE_DELAY_MS = 100;
const CLOSE_HANDSHAKE_MS = 1000;
const DROP_AFTER_INTERIMS = 2;
const OP = { text: 0x1, binary: 0x2, close: 0x8, ping: 0x9, pong: 0xa };
const MAX_16_BIT = 0xffff;

const WORDS = FAKE_VOICE_PHRASE.split(' ');

function encodeFrame(opcode, payload) {
  const length = payload.length;
  let head;
  if (length < 126) head = Buffer.from([0x80 | opcode, length]);
  else if (length <= MAX_16_BIT) head = Buffer.from([0x80 | opcode, 126, length >> 8, length & 0xff]);
  else {
    head = Buffer.alloc(10);
    head[0] = 0x80 | opcode;
    head[1] = 127;
    head.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([head, payload]);
}

// Lee tramas del cliente de un flujo de bytes; devuelve una función que se alimenta con cada trozo.
function frameReader(onFrame) {
  let buffer = Buffer.alloc(0);
  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (let frame = takeFrame(buffer); frame !== null; frame = takeFrame(buffer)) {
      buffer = buffer.subarray(frame.consumed);
      onFrame(frame);
    }
  };
}

function takeFrame(buffer) {
  if (buffer.length < 2) return null;
  const masked = (buffer[1] & 0x80) !== 0;
  let length = buffer[1] & 0x7f;
  let offset = 2;
  if (length === 126) {
    if (buffer.length < 4) return null;
    length = buffer.readUInt16BE(2);
    offset = 4;
  } else if (length === 127) {
    if (buffer.length < 10) return null;
    length = Number(buffer.readBigUInt64BE(2));
    offset = 10;
  }
  const maskLength = masked ? 4 : 0;
  if (buffer.length < offset + maskLength + length) return null;
  const payload = Buffer.from(buffer.subarray(offset + maskLength, offset + maskLength + length));
  if (masked) for (let i = 0; i < payload.length; i++) payload[i] ^= buffer[offset + (i % 4)];
  return { fin: (buffer[0] & 0x80) !== 0, opcode: buffer[0] & 0x0f, payload, consumed: offset + maskLength + length };
}

const closePayload = (code) => Buffer.from([code >> 8, code & 0xff]);

function rejectUpgrade(socket, status, reason) {
  const body = JSON.stringify({ type: 'error', error: { type: reason } });
  socket.end(`HTTP/1.1 ${status}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`);
}

// Un socket ya negociado: reparte las tramas del cliente y escribe las del servidor.
function serveConnection(socket, record, scenario) {
  let interimsSent = 0;
  let closing = false;
  const sendJson = (body) => socket.write(encodeFrame(OP.text, Buffer.from(JSON.stringify(body))));
  const closeWith = (code) => {
    if (closing) return;
    closing = true;
    record.closeCode = code;
    socket.write(encodeFrame(OP.close, closePayload(code)));
    setTimeout(() => socket.end(), CLOSE_HANDSHAKE_MS).unref();
  };
  const sendInterims = () => {
    const target = Math.min(Math.floor(record.audioBytes / BYTES_PER_INTERIM), WORDS.length);
    while (interimsSent < target && !closing) {
      interimsSent += 1;
      sendJson({ type: 'TranscriptInterim', data: WORDS.slice(0, interimsSent).join(' ') });
      if (scenario() === 'drop' && interimsSent >= DROP_AFTER_INTERIMS) closeWith(1011);
    }
  };
  const onText = (raw) => {
    const type = JSON.parse(raw).type;
    if (type === 'KeepAlive') record.keepAlives += 1;
    if (type !== 'CloseStream') return;
    record.closeStream = true;
    if (scenario() === 'dropOnStop') return closeWith(1011);
    sendJson({ type: 'TranscriptText', data: FAKE_VOICE_PHRASE });
    sendJson({ type: 'TranscriptEndpoint' });
    setTimeout(() => closeWith(1000), CLOSE_DELAY_MS);
  };
  // Tras el upgrade el servidor HTTP ya no escucha los errores del socket: un cliente que cancela y corta la conexión
  // (ECONNRESET) tumbaría el proceso de la tanda. Se anota en la conexión, como el código de cierre.
  socket.on('error', (error) => {
    record.socketError = error.code ?? error.message;
  });
  socket.on('data', frameReader((frame) => {
    if (frame.opcode === OP.binary) {
      record.audioBytes += frame.payload.length;
      sendInterims();
    } else if (frame.opcode === OP.text) onText(frame.payload.toString('utf8'));
    else if (frame.opcode === OP.ping) socket.write(encodeFrame(OP.pong, frame.payload));
    else if (frame.opcode === OP.close) {
      if (!closing) socket.write(encodeFrame(OP.close, frame.payload.subarray(0, 2)));
      socket.end();
    }
  }));
}

function newRecord(req) {
  return {
    query: req.url.split('?')[1] ?? '',
    headerNames: Object.keys(req.headers),
    hasBearerTestToken: req.headers.authorization === `Bearer ${TEST_ACCOUNT_TOKEN}`,
    userAgent: req.headers['user-agent'] ?? null,
    keyterms: req.headers['x-config-keyterms'] ?? null,
    audioBytes: 0,
    keepAlives: 0,
    closeStream: false,
    closeCode: null,
    socketError: null,
  };
}

// Lo que contesta el endpoint a quien no entra: por escenario y, si no, por el token.
function refusalFor(scenario, record) {
  if (scenario === 'policy403') return { status: 403, type: 'permission_error' };
  if (scenario === 'expired401' || !record.hasBearerTestToken) return { status: 401, type: 'authentication_error' };
  return null;
}

const pathOf = (req) => req.url.split('?')[0];

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (part) => (body += part));
    req.on('end', () => resolve(body));
  });
}

// `options.scenario`: el escenario inicial. Devuelve { port, url, connections, setScenario, close }.
export async function startFakeVoiceServer(options = {}) {
  let scenario = options.scenario ?? 'ok';
  const connections = [];
  const sockets = new Set();
  const server = http.createServer(async (req, res) => {
    if (req.method === 'POST' && pathOf(req) === '/__scenario') {
      const next = JSON.parse(await readBody(req)).scenario;
      if (!FAKE_VOICE_SCENARIOS.includes(next)) return sendJson(res, 400, { error: `escenario desconocido: ${JSON.stringify(next)}` });
      scenario = next;
      return sendJson(res, 200, { scenario });
    }
    if (req.method === 'GET' && pathOf(req) === '/__stats') return sendJson(res, 200, { scenario, connections });
    if (pathOf(req) !== STREAM_PATH) return sendJson(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'Not found' } });
    const refusal = refusalFor(scenario, newRecord(req));
    if (refusal !== null) return sendJson(res, refusal.status, { type: 'error', error: { type: refusal.type } });
    return sendJson(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'Not found' } });
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.on('upgrade', (req, socket) => {
    const record = newRecord(req);
    const key = req.headers['sec-websocket-key'];
    if (pathOf(req) !== STREAM_PATH) return rejectUpgrade(socket, '404 Not Found', 'not_found_error');
    const refusal = refusalFor(scenario, record);
    if (refusal !== null) return rejectUpgrade(socket, `${refusal.status} Refused`, refusal.type);
    if (typeof key !== 'string' || req.headers['sec-websocket-version'] !== '13') return rejectUpgrade(socket, '400 Bad Request', 'invalid_request_error');
    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    connections.push(record);
    return serveConnection(socket, record, () => scenario);
  });
  const port = await listenLoopback(server);
  return {
    port,
    url: `ws://127.0.0.1:${port}`,
    connections,
    setScenario: (next) => {
      scenario = next;
    },
    close: () => {
      for (const socket of sockets) socket.destroy();
      return new Promise((done) => server.close(done));
    },
  };
}

// --- Uso desde la linea de comandos ------------------------------------------------------------------

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const fake = await startFakeVoiceServer({ scenario: argValue('--scenario') ?? 'ok' });
  console.log(`servidor de voz falso en ${fake.url} (escenarios: ${FAKE_VOICE_SCENARIOS.join(', ')}; registro en /__stats)`);
}

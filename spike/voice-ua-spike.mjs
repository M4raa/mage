// Sonda del endpoint de voz del CLI de Claude (voice_stream): qué hace con el User-Agent de Mage y con un GET sin upgrade.
// Contra el proveedor real, con el token de una cuenta por suscripción, sin ningún turno de modelo.
//
// Uso:  node spike/voice-ua-spike.mjs --run=M1|M2|M3 --wav=<fichero.wav> [--config-dir=<dir de la cuenta>] [--cli-version=<v>]
//   M1  WebSocket con `User-Agent: claude-code/<versión>` y SIN `x-app` ni `anthropic-client-platform`: ¿abre y transcribe?
//   M2  GET sin upgrade a la misma URL con el token válido: anota el estado HTTP.
//   M3  El mismo GET con `Authorization: Bearer x`: anota el estado HTTP.
//
// El WAV es PCM 16 kHz, 16 bits, mono (se genera con System.Speech; el bloque `data` se localiza, no se supone la
// cabecera de 44 bytes). El token se lee en memoria y NUNCA se imprime ni se guarda: el log no lleva `Authorization`.
// Un token caducado PARA sin renovarlo. Un spike para un CLI se mide, no se deduce: la versión sale en el log.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const WS_BASE = 'wss://api.anthropic.com';
const HTTP_BASE = 'https://api.anthropic.com';
const STREAM_PATH = '/api/ws/speech_to_text/voice_stream';
const KEEPALIVE = '{"type":"KeepAlive"}';
const CLOSE_STREAM = '{"type":"CloseStream"}';
const KEEPALIVE_MS = 8000;
const CHUNK_BYTES = 3200; // 100 ms a 16 kHz, 16 bits, mono
const CHUNK_MS = 100;
const FINAL_WAIT_MS = 15000;
const HTTP_TIMEOUT_MS = 10000;
const BODY_PREVIEW_CHARS = 300;
const RUNS = ['M1', 'M2', 'M3'];

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, ...v] = a.replace(/^--/, '').split('=');
    return [k, v.length ? v.join('=') : true];
  }),
);
if (!RUNS.includes(args.run)) throw new Error(`--run tiene que ser uno de ${RUNS.join(', ')} (recibido ${JSON.stringify(args.run)})`);
if (args.run === 'M1' && typeof args.wav !== 'string') throw new Error('M1 necesita --wav=<fichero.wav>');

const log = (o) => console.log(JSON.stringify({ run: args.run, ...o }));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function readToken() {
  const dir = typeof args['config-dir'] === 'string' ? args['config-dir'] : join(homedir(), '.claude');
  const oauth = JSON.parse(readFileSync(join(dir, '.credentials.json'), 'utf8'))?.claudeAiOauth;
  if (typeof oauth?.accessToken !== 'string' || oauth.accessToken === '') throw new Error('Sin claudeAiOauth.accessToken');
  if (typeof oauth.expiresAt === 'number' && oauth.expiresAt <= Date.now()) throw new Error('Token caducado: PARA sin renovar');
  return oauth.accessToken;
}

function cliVersion() {
  if (typeof args['cli-version'] === 'string') return args['cli-version'];
  const out = execFileSync('claude', ['--version'], { encoding: 'utf8' });
  const match = /^(\d+\.\d+\.\d+)/.exec(out.trim());
  if (match === null) throw new Error(`No se entiende la versión del CLI: ${JSON.stringify(out)}`);
  return match[1];
}

function readPcm(file) {
  const b = readFileSync(file);
  let o = 12;
  while (o + 8 <= b.length) {
    const id = b.toString('latin1', o, o + 4);
    const size = b.readUInt32LE(o + 4);
    if (id === 'data') return b.subarray(o + 8, o + 8 + size);
    o += 8 + size + (size & 1);
  }
  throw new Error(`Sin bloque data en ${file}`);
}

// Query en el orden del CLI, más `forward_interims=typed` (lo que pide Mage para pintar los parciales).
function streamQuery() {
  return new URLSearchParams({
    encoding: 'linear16', sample_rate: '16000', channels: '1', endpointing_ms: '300', utterance_end_ms: '1000',
    language: 'es', use_conversation_engine: 'true', forward_interims: 'typed',
  }).toString();
}

async function runWebSocket(token, version) {
  const pcm = readPcm(args.wav);
  const url = `${WS_BASE}${STREAM_PATH}?${streamQuery()}`;
  const headers = { Authorization: `Bearer ${token}`, 'User-Agent': `claude-code/${version}` };
  log({ ev: 'start', node: process.version, cliVersion: version, pcmBytes: pcm.length, url, headerNames: Object.keys(headers) });
  return new Promise((resolve) => {
    const t0 = Date.now();
    const at = () => Date.now() - t0;
    const ws = new WebSocket(url, { headers });
    ws.binaryType = 'arraybuffer';
    const counts = {};
    let opened = false; let lastText = ''; let keepAlive = null; let finalWait = null; let done = false;
    const finish = (extra) => {
      if (done) return;
      done = true;
      clearInterval(keepAlive);
      clearTimeout(finalWait);
      resolve({ opened, counts, lastText, ...extra });
    };
    ws.addEventListener('open', async () => {
      opened = true;
      log({ ev: 'open', ms: at(), protocol: ws.protocol, extensions: ws.extensions });
      ws.send(KEEPALIVE);
      keepAlive = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send(KEEPALIVE); }, KEEPALIVE_MS);
      for (let i = 0; i < pcm.length && ws.readyState === WebSocket.OPEN; i += CHUNK_BYTES) {
        ws.send(pcm.subarray(i, i + CHUNK_BYTES));
        await sleep(CHUNK_MS);
      }
      if (ws.readyState !== WebSocket.OPEN) return;
      ws.send(CLOSE_STREAM);
      log({ ev: 'sent-closestream', ms: at() });
      finalWait = setTimeout(() => { log({ ev: 'final-wait-timeout', ms: at() }); try { ws.close(1000); } catch { /* ya cerrado */ } finish({ timeout: true }); }, FINAL_WAIT_MS);
    });
    ws.addEventListener('message', (e) => {
      const raw = typeof e.data === 'string' ? e.data : Buffer.from(e.data).toString('utf8');
      let msg;
      try { msg = JSON.parse(raw); } catch { msg = { type: '(no-json)' }; }
      counts[msg.type] = (counts[msg.type] ?? 0) + 1;
      log({ ev: 'recv', ms: at(), type: msg.type, keys: Object.keys(msg), ...(typeof msg.data === 'string' && { data: msg.data }) });
      if ((msg.type === 'TranscriptText' || msg.type === 'TranscriptInterim') && msg.data) lastText = msg.data;
    });
    ws.addEventListener('error', (e) => log({ ev: 'error', ms: at(), message: String(e?.message ?? e?.error?.message ?? 'error') }));
    ws.addEventListener('close', (e) => { log({ ev: 'close', ms: at(), code: e.code, reason: e.reason, wasClean: e.wasClean }); finish({ closeCode: e.code }); });
  });
}

// GET sin upgrade a la misma URL (`http(s)`), con las mismas cabeceras. Solo se anota el estado y un trozo del cuerpo.
async function runPlainGet(token, version) {
  const url = `${HTTP_BASE}${STREAM_PATH}?${streamQuery()}`;
  const headers = { Authorization: `Bearer ${token}`, 'User-Agent': `claude-code/${version}` };
  log({ ev: 'start', node: process.version, cliVersion: version, url, headerNames: Object.keys(headers) });
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
  const body = await response.text();
  log({ ev: 'response', status: response.status, contentType: response.headers.get('content-type'), bodyChars: body.length, bodyPreview: body.slice(0, BODY_PREVIEW_CHARS) });
}

async function main() {
  const version = cliVersion();
  if (args.run === 'M1') {
    const result = await runWebSocket(readToken(), version);
    log({ ev: 'result', ...result });
    return;
  }
  const token = args.run === 'M2' ? readToken() : 'x';
  await runPlainGet(token, version);
}

// Solo el nombre (y el código): el mensaje de undici cita el valor de la cabecera, o sea el token.
main().catch((e) => { console.error(`sonda: ${e.name}${e.code === undefined ? '' : ` ${e.code}`}`); process.exitCode = 1; });

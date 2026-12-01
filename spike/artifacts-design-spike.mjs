// Mage — Spike: cómo aparecen los diseños de Claude (artifacts hechos con el tipo «Design») en la lista
// de artifacts de claude.ai, la misma que usa la herramienta Artifact del CLI.
//
// Qué mide, con el token OAuth de UNA cuenta y las cabeceras de `artifacts-endpoints-spike.mjs`:
//   1. `GET /api/frame/artifacts?rel=mine|shared&sort=last_viewed&limit=N` dos veces por `rel`: con
//      `kind=page,document` (lo que pide el CLI 2.1.319) y SIN el parámetro `kind`;
//   2. la misma lista con `rel=mine&kind=design`;
//   3. si alguna fila no es `page`/`document` o trae un `type_slug` con «design», el boot
//      `GET /api/frame/<id>?via=model_read&bk=probe` de UNA de ellas (sin descargar contenido).
//
// Cómo se ejecuta:
//   node spike/artifacts-design-spike.mjs --config-dir=<config dir de la cuenta> [--out=<carpeta>]
//     [--only=<etiqueta>,<etiqueta>]   (repite solo esas listas de LIST_PLAN, y el boot si sale candidata)
// `--out` vale por defecto `.verify-out/design-spike` (ignorado por git).
//
// Qué guarda: por petición, el status y las claves de primer nivel de la respuesta; por fila, SOLO
// `kind`, `type_slug`, `type_title`, `plain_page`, `source`, si trae `thumbnail_url` y la forma de
// `open_url` (host y primer segmento de la ruta, sin id). Del boot, las claves de primer nivel y
// `files[]` con la ruta reducida a su extensión. Nunca títulos, ids, tokens ni contenido.
//
// Garantías: solo GET; no escribe nada en el servidor; como mucho 20 peticiones, separadas 1 s. NUNCA
// imprime ni guarda el token. No lo renueva: con un 401 se para y lo dice.
//
// NO es código de producción. Identificadores en inglés, comentarios en castellano.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

// Versión del CLI contra la que se midieron rutas y cabeceras (y que va en el User-Agent).
const CLI_VERSION = '2.1.319';
const API_BASE = 'https://api.anthropic.com';
const OAUTH_BETA = 'oauth-2025-04-20';
const FRAME_REFUSAL_TYPE = 'application/vnd.ant.frame-refusal+json';
const LIST_LIMIT = 50;
const REQUEST_GAP_MS = 1000;
const MAX_REQUESTS = 20;
const CLI_KINDS = 'page,document';
const PLAIN_KINDS = new Set(['page', 'document']);

// Las cinco listas de la medición, en orden. `kind: null` = sin el parámetro.
const LIST_PLAN = [
  { label: 'mine-cli-kinds', rel: 'mine', kind: CLI_KINDS },
  { label: 'mine-no-kind', rel: 'mine', kind: null },
  { label: 'shared-cli-kinds', rel: 'shared', kind: CLI_KINDS },
  { label: 'shared-no-kind', rel: 'shared', kind: null },
  { label: 'mine-kind-design', rel: 'mine', kind: 'design' },
];

function parseArgs(argv) {
  const args = Object.fromEntries(
    argv.filter((a) => a.startsWith('--')).map((a) => {
      const [key, ...rest] = a.slice(2).split('=');
      return [key, rest.join('=')];
    }),
  );
  if (!args['config-dir']) throw new Error(`Falta --config-dir (recibido: ${JSON.stringify(argv)})`);
  const credentialsPath = join(args['config-dir'], '.credentials.json');
  if (!existsSync(credentialsPath)) throw new Error(`No existe ${credentialsPath}`);
  // `--only=<label>,<label>` repite solo esas listas (y el boot, si sale candidata).
  const only = args.only ? args.only.split(',') : null;
  const plan = only ? LIST_PLAN.filter((step) => only.includes(step.label)) : LIST_PLAN;
  if (plan.length === 0) throw new Error(`--only no nombra ninguna lista conocida (recibido: ${args.only})`);
  return { credentialsPath, plan, outDir: args.out || join('.verify-out', 'design-spike') };
}

// El token vive solo en memoria: nunca se imprime ni se escribe.
function readAccessToken(credentialsPath) {
  const parsed = JSON.parse(readFileSync(credentialsPath, 'utf8'));
  const token = parsed?.claudeAiOauth?.accessToken;
  if (typeof token !== 'string' || token.length === 0) {
    throw new Error(`${credentialsPath} no trae claudeAiOauth.accessToken`);
  }
  return token;
}

// Cabeceras de usageService.ts más las de `xu()` del CLI (las de artifacts-endpoints-spike.mjs).
function buildHeaders(token, sessionId) {
  return {
    Authorization: `Bearer ${token}`,
    'anthropic-beta': OAUTH_BETA,
    'User-Agent': `claude-code/${CLI_VERSION}`,
    Accept: `application/json, ${FRAME_REFUSAL_TYPE}`,
    'X-Frame-CP': 'go',
    'X-Frame-Surface': 'code',
    'X-Frame-Platform': 'cli',
    'X-Frame-Client-Version': CLI_VERSION,
    'X-Frame-Session-Id': sessionId,
  };
}

function createFetcher(headers) {
  let count = 0;
  let lastAt = 0;
  return async function get(path) {
    if (count >= MAX_REQUESTS) throw new Error(`Tope de ${MAX_REQUESTS} peticiones alcanzado en ${path}`);
    const wait = lastAt + REQUEST_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    count += 1;
    lastAt = Date.now();
    const res = await fetch(API_BASE + path, { method: 'GET', headers, redirect: 'manual' });
    const text = await res.text();
    if (res.status === 401) throw new Error(`401 en ${path}: token caducado; renuévalo con el CLI y repite`);
    const errorText = res.status >= 400 ? text.slice(0, 300) : undefined;
    return { status: res.status, contentType: res.headers.get('content-type') ?? '', bytes: text.length, json: parseJson(text), errorText };
  };
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch (error) {
    return { unparseable: true, reason: String(error.message) };
  }
}

// Host y primer segmento de la ruta, sin el id: `https://claude.ai/artifact/…`.
function describeOpenUrl(value) {
  if (typeof value !== 'string') return typeof value;
  if (!URL.canParse(value)) return 'unparseable';
  const url = new URL(value);
  const firstSegment = url.pathname.split('/').filter(Boolean)[0] ?? '';
  return `${url.protocol}//${url.host}/${firstSegment}/…`;
}

function describeRow(row) {
  return {
    kind: row.kind,
    type_slug: row.type_slug,
    type_title: row.type_title,
    plain_page: row.plain_page,
    source: row.source,
    thumbnail_url: typeof row.thumbnail_url === 'string' ? 'sí' : 'no',
    open_url: describeOpenUrl(row.open_url),
  };
}

// Lo que se guarda de una lista: status, claves de primer nivel y filas reducidas.
function describeList(res) {
  const rows = Array.isArray(res.json?.artifacts) ? res.json.artifacts : [];
  const topLevel = res.json && typeof res.json === 'object' && !res.json.unparseable ? Object.keys(res.json) : [];
  const { errorText } = res;
  return {
    status: res.status,
    contentType: res.contentType,
    bytes: res.bytes,
    topLevel,
    kindFilter: res.json?.kind_filter,
    hasNextPage: typeof res.json?.next_page_token === 'string',
    rowCount: rows.length,
    rows: rows.map(describeRow),
    errorText,
  };
}

function countBy(rows) {
  const counts = {};
  for (const row of rows) {
    const key = `${row.kind ?? '∅'} / ${row.type_slug ?? '∅'}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

// Medido: una fila de diseño es `kind: page` con `type_title: "Design"`; su `type_slug` es un UUID.
function isDesignCandidate(row) {
  if (!PLAIN_KINDS.has(row.kind)) return true;
  return [row.type_slug, row.type_title].some((v) => typeof v === 'string' && /design/i.test(v));
}

// La fila candidata se busca en las respuestas crudas (su id solo vive en memoria).
function pickCandidate(rawLists) {
  for (const raw of rawLists) {
    const rows = Array.isArray(raw.json?.artifacts) ? raw.json.artifacts : [];
    const found = rows.find((row) => isDesignCandidate(row) && typeof row.id === 'string');
    if (found) return found;
  }
  return null;
}

async function measureBoot(get, row) {
  const res = await get(`/api/frame/${encodeURIComponent(row.id)}?via=model_read&bk=probe`);
  const files = Array.isArray(res.json?.files) ? res.json.files : [];
  return {
    status: res.status,
    candidate: { kind: row.kind, type_slug: row.type_slug },
    topLevel: res.json && typeof res.json === 'object' ? Object.keys(res.json) : [],
    files: files.map((f, i) => ({ path: `FILE${i + 1}${extname(String(f.path ?? ''))}`, contentType: f.contentType })),
  };
}

async function main() {
  const { credentialsPath, plan, outDir } = parseArgs(process.argv.slice(2));
  mkdirSync(outDir, { recursive: true });
  const get = createFetcher(buildHeaders(readAccessToken(credentialsPath), randomUUID()));
  const results = { cliVersion: CLI_VERSION, lists: {}, boot: null };
  const rawLists = [];
  for (const step of plan) {
    const query = new URLSearchParams({ rel: step.rel, ...(step.kind !== null && { kind: step.kind }), sort: 'last_viewed', limit: String(LIST_LIMIT) });
    const res = await get(`/api/frame/artifacts?${query}`);
    rawLists.push(res);
    results.lists[step.label] = { query: query.toString(), ...describeList(res) };
    console.log(`${step.label}: ${res.status}, ${results.lists[step.label].rowCount} filas`, countBy(results.lists[step.label].rows));
  }
  const candidate = pickCandidate(rawLists);
  if (candidate) results.boot = await measureBoot(get, candidate);
  console.log(candidate ? `boot de una fila ${candidate.kind}/${candidate.type_slug ?? '∅'}: ${results.boot.status}` : 'Ninguna fila de diseño: sin boot');
  writeFileSync(join(outDir, 'results.json'), JSON.stringify(results, null, 2));
  console.log(`Resultados (sin ids ni títulos) en ${join(outDir, 'results.json')}`);
}

main().catch((error) => {
  console.error(`spike: ${error.message}`);
  process.exitCode = 1;
});

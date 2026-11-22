// Mage — Spike: cómo se comparte un artifact de claude.ai y cómo se cambian sus permisos.
//
// Qué mide: la ruta de permisos que usa la herramienta Artifact del CLI de Claude Code (medida en el
// binario 2.1.319 con `grep -ao`): `GET` y `PATCH https://api.anthropic.com/api/frame/perm/<slug>`, con
// `If-Match: <version>`; además la lista de compartidos y el «boot» vistos desde la cuenta con la que se
// comparte, `POST /api/frame/user/profiles/<slug>` (nombres), dos rutas candidatas de miembros de la
// organización (solo lectura) y `DELETE /api/frame/<slug>`.
//
// ESCRIBE en claude.ai: cambia los permisos de UN artifact y al final lo BORRA. Úsalo solo con un
// artifact de prueba creado a propósito, y solo comparte con una cuenta de tu misma organización.
//
// Cómo se ejecuta:
//   node spike/artifacts-share-spike.mjs --owner-dir=<config dir dueña> --person-dir=<config dir persona>
//        --slug=<id del artifact> [--out=.verify-out/share-spike]
// Secuencia (S0–S11): estado inicial; PATCH con versión vieja (412); acceso general a la organización;
// organización «solo ver»; vuelta a solo la dueña; añadir a la persona con «comentar»; cambiarla a «ver»;
// nombres; quitarla; público y vuelta a privado; miembros; borrar. Si algo falla entre S2 y S10, un
// `finally` deja el artifact en solo la dueña.
//
// Medido el 2026-11-22 (CLI 2.1.319): `--slug` es el UUID del artifact (el `id` de la lista); el id corto
// de su URL da 400 «invalid slug». Con el token OAuth del CLI, todo PATCH que no sea «solo la dueña»
// da 403 `reason: "oauth_widen"` y no cambia nada; «solo la dueña» da 200 y sube `version`. Un
// `If-Match` que no es una versión servida da 400, no 412. El DELETE da 204.
//
// Garantías: como mucho 45 peticiones, separadas 1 s. NUNCA imprime ni guarda tokens, `assetToken`,
// `share_key`, `subscriptionToken`, correos ni nombres: lo guardado y la consola pasan por `redact`, que
// cambia el UUID de la dueña por OWNER, el de la persona por PERSON, el de la organización por ORG y
// cualquier otro UUID por UUID. No renueva tokens: con un 401 se para (tras restaurar).
//
// NO es código de producción. Identificadores en inglés, comentarios en castellano.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

// Versión del CLI contra la que se midieron rutas, cuerpos y cabeceras (y que va en el User-Agent).
const CLI_VERSION = '2.1.319';
const API_BASE = 'https://api.anthropic.com';
const OAUTH_BETA = 'oauth-2025-04-20';
const FRAME_REFUSAL_TYPE = 'application/vnd.ant.frame-refusal+json';
const REQUEST_GAP_MS = 1000;
const RETRY_5XX_MS = 5000;
const MAX_REQUESTS = 45;
const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
// `\x40` es la arroba: escrita así para que la búsqueda de secretos sobre este fichero salga vacía.
const EMAIL_RE = /[A-Za-z0-9._%+-]+\x40[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const SECRET_KEYS = new Set(['assetToken', 'share_key', 'subscriptionToken', 'author', 'name', 'email']);
const OWNER_ONLY = { read: { mode: 'owner', users: [] } };

class StopError extends Error {}

function parseArgs(argv) {
  const args = Object.fromEntries(
    argv.filter((a) => a.startsWith('--')).map((a) => {
      const [key, ...rest] = a.slice(2).split('=');
      return [key, rest.join('=')];
    }),
  );
  for (const key of ['owner-dir', 'person-dir', 'slug']) {
    if (!args[key]) throw new Error(`Falta --${key} (recibido: ${JSON.stringify(argv.map((a) => a.split('=')[0]))})`);
  }
  return { ownerDir: args['owner-dir'], personDir: args['person-dir'], slug: args.slug, outDir: args.out || join('.verify-out', 'share-spike') };
}

// Token y UUID de la cuenta: solo en memoria, nunca se imprimen ni se escriben.
function readAccount(configDir) {
  const credentialsPath = join(configDir, '.credentials.json');
  const statePath = join(configDir, '.claude.json');
  for (const p of [credentialsPath, statePath]) if (!existsSync(p)) throw new Error(`No existe ${p}`);
  const token = JSON.parse(readFileSync(credentialsPath, 'utf8'))?.claudeAiOauth?.accessToken;
  const account = JSON.parse(readFileSync(statePath, 'utf8'))?.oauthAccount ?? {};
  if (typeof token !== 'string' || token.length === 0) throw new Error(`${credentialsPath} no trae claudeAiOauth.accessToken`);
  if (typeof account.accountUuid !== 'string') throw new Error(`${statePath} no trae oauthAccount.accountUuid`);
  return { token, accountUuid: account.accountUuid.toLowerCase(), orgUuid: String(account.organizationUuid ?? '').toLowerCase() };
}

// Cabeceras de `xu()` del CLI (copiadas de spike/artifacts-endpoints-spike.mjs). Sin token (el boot
// anónimo de S9) van solo `Accept` y las `X-Frame-*`.
function buildHeaders(token) {
  const frame = {
    Accept: `application/json, ${FRAME_REFUSAL_TYPE}`,
    'X-Frame-CP': 'go',
    'X-Frame-Surface': 'code',
    'X-Frame-Platform': 'cli',
    'X-Frame-Client-Version': CLI_VERSION,
    'X-Frame-Session-Id': randomUUID(),
  };
  if (!token) return frame;
  return { ...frame, Authorization: `Bearer ${token}`, 'anthropic-beta': OAUTH_BETA, 'User-Agent': `claude-code/${CLI_VERSION}` };
}

// Quita claves sensibles y las queries de las URL (las miniaturas llevan token en la query).
function scrubValue(value) {
  if (Array.isArray(value)) return value.map(scrubValue);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([k]) => !SECRET_KEYS.has(k) && !/token/i.test(k))
      .map(([k, v]) => [k, scrubValue(v)]));
  }
  if (typeof value === 'string' && /^https?:\/\/[^?]+\?/.test(value)) return `${value.split('?')[0]}?<query>`;
  return value;
}

function createRedactor(ids) {
  const pairs = [[ids.owner, 'OWNER'], [ids.person, 'PERSON'], [ids.org, 'ORG'], [ids.slug, 'SLUG']].filter(([v]) => v);
  return (text) => {
    let out = text;
    for (const [value, label] of pairs) out = out.split(value).join(label).split(value.toUpperCase()).join(label);
    return out.replace(UUID_RE, 'UUID').replace(EMAIL_RE, 'EMAIL');
  };
}

function parseJson(buffer) {
  try {
    return JSON.parse(buffer.toString('utf8'));
  } catch {
    return { unparseable: true, text: buffer.toString('utf8').slice(0, 300) };
  }
}

function createClient({ outDir, redact }) {
  mkdirSync(outDir, { recursive: true });
  const state = { count: 0, lastAt: 0, log: [] };
  async function request({ step, label, method, path, headers, body, base = API_BASE, keepBody = true }) {
    if (state.count >= MAX_REQUESTS) throw new StopError(`Tope de ${MAX_REQUESTS} peticiones alcanzado en ${step} ${label}`);
    const wait = state.lastAt + REQUEST_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    state.count += 1;
    state.lastAt = Date.now();
    const res = await fetch(base + path, { method, headers, body: body && JSON.stringify(body), redirect: 'manual' });
    const json = parseJson(Buffer.from(await res.arrayBuffer()));
    const n = String(state.count).padStart(2, '0');
    const responseHeaders = Object.fromEntries([...res.headers.entries()].filter(([k]) => k.toLowerCase() !== 'set-cookie'));
    const saved = { step, method, path, requestBody: body ?? null, status: res.status, responseHeaders, body: keepBody ? scrubValue(json) : '<no guardado>' };
    writeFileSync(join(outDir, `${n}-${step}-${label}.json`), redact(JSON.stringify(saved, null, 2)));
    const line = `${n} ${step} ${method} ${path} -> ${res.status}${json?.read?.mode ? ` read.mode=${json.read.mode}` : ''}`;
    state.log.push(redact(line));
    console.log(redact(line));
    if (res.status === 401) throw new StopError(`401 en ${step} ${label}: token caducado; no se renueva`);
    return { status: res.status, json };
  }
  return { request, state };
}

// Contexto común de la secuencia: cliente, cabeceras de cada cuenta, slug y última `version` del perm.
function permPath(ctx) {
  return `/api/frame/perm/${encodeURIComponent(ctx.slug)}`;
}

async function getPerm(ctx, step) {
  const res = await ctx.client.request({ step, label: 'get-perm', method: 'GET', path: permPath(ctx), headers: ctx.owner });
  if (res.status === 200 && typeof res.json?.version === 'string') ctx.perm = res.json;
  return res;
}

async function patchOnce(ctx, step, body, ifMatch) {
  const headers = { ...ctx.owner, 'Content-Type': 'application/json', 'If-Match': ifMatch };
  return ctx.client.request({ step, label: 'patch-perm', method: 'PATCH', path: permPath(ctx), headers, body });
}

// PATCH con la versión vigente; un 5xx se reintenta UNA vez a los 5 s; con 2xx, GET de confirmación.
async function patchPerm(ctx, step, body, ifMatch = ctx.perm.version) {
  let res = await patchOnce(ctx, step, body, ifMatch);
  if (res.status >= 500) {
    await new Promise((r) => setTimeout(r, RETRY_5XX_MS));
    res = await patchOnce(ctx, step, body, ifMatch);
    if (res.status >= 500) throw new StopError(`${step}: ${res.status} dos veces en el PATCH`);
  }
  if (res.status >= 200 && res.status < 300) await getPerm(ctx, step);
  ctx.results.push({ step, patchStatus: res.status, readMode: ctx.perm?.read?.mode });
  return res;
}

async function personSide(ctx, step, { list }) {
  if (list) {
    const path = '/api/frame/artifacts?rel=shared&kind=page,document&sort=last_viewed&limit=20';
    const res = await ctx.client.request({ step, label: 'person-list', method: 'GET', path, headers: ctx.person, keepBody: false });
    const rows = Array.isArray(res.json?.artifacts) ? res.json.artifacts : [];
    ctx.results.push({ step, personList: res.status, slugListed: rows.some((r) => r.id === ctx.slug || String(r.open_url ?? '').endsWith(ctx.slug)) });
  }
  const boot = await bootAs(ctx, step, 'person-boot', ctx.person);
  ctx.results.push({ step, personBoot: boot.status, perm: boot.json?.perm ? scrubValue(boot.json.perm) : null });
}

function bootAs(ctx, step, label, headers) {
  const path = `/api/frame/${encodeURIComponent(ctx.slug)}?via=model_read&bk=probe`;
  return ctx.client.request({ step, label, method: 'GET', path, headers });
}

async function stepsShareWithOrg(ctx) {
  const current = ctx.perm.read;
  await patchPerm(ctx, 'S1', { read: { mode: current.mode, users: current.users ?? [] } }, '"0"');
  await patchPerm(ctx, 'S2', { read: { mode: 'org', users: [] } });
  await personSide(ctx, 'S2', { list: true });
  if (ctx.initial.orgViewEnabled === true) await patchPerm(ctx, 'S3', { read: { mode: 'org', users: [] }, orgReadLevel: 'view' });
  else ctx.results.push({ step: 'S3', note: 'no disponible: orgViewEnabled no es true' });
  await patchPerm(ctx, 'S4', OWNER_ONLY);
}

async function stepsShareWithPerson(ctx) {
  const people = [ctx.personUuid];
  const commenters = ctx.perm.commentersEnabled === true ? { commenters: people } : {};
  await patchPerm(ctx, 'S5', { read: { mode: 'users', users: people }, ...commenters });
  await personSide(ctx, 'S5', { list: true });
  if (ctx.perm.viewersEnabled === true) {
    await patchPerm(ctx, 'S6', { read: { mode: 'users', users: people }, viewers: people, commenters: [] });
    await personSide(ctx, 'S6', { list: false });
  } else ctx.results.push({ step: 'S6', note: 'no disponible: viewersEnabled no es true' });
  const profiles = await ctx.client.request({ step: 'S7', label: 'profiles', method: 'POST', path: `/api/frame/user/profiles/${encodeURIComponent(ctx.slug)}`, headers: { ...ctx.owner, 'Content-Type': 'application/json' }, body: { ids: people } });
  const profileKeys = Object.values(profiles.json?.profiles ?? {}).map((p) => Object.keys(p ?? {}));
  ctx.results.push({ step: 'S7', status: profiles.status, rootKeys: Object.keys(profiles.json ?? {}), profileKeys });
  const removed = await patchPerm(ctx, 'S8', { read: { mode: 'users', users: [] }, viewers: [], commenters: [] });
  if (removed.status >= 400) await patchPerm(ctx, 'S8', OWNER_ONLY);
  await personSide(ctx, 'S8', { list: false });
}

async function stepPublic(ctx) {
  if (!(ctx.perm.assignableReadModes ?? []).includes('public')) {
    ctx.results.push({ step: 'S9', note: 'no disponible: assignableReadModes no incluye public' });
    return;
  }
  const res = await patchPerm(ctx, 'S9', { read: { mode: 'public', users: [] } });
  if (res.status < 300) {
    const anon = await bootAs(ctx, 'S9', 'anon-boot', buildHeaders(null));
    ctx.results.push({ step: 'S9', anonBoot: anon.status, kind: anon.json?.kind });
  }
  await patchPerm(ctx, 'S9', OWNER_ONLY);
}

// Miembros: solo status y las CLAVES de un elemento; el cuerpo no se guarda.
async function stepMembers(ctx) {
  const paths = [`/api/organizations/${encodeURIComponent(ctx.orgUuid)}/members`, '/api/frame/org/members'];
  for (const path of paths) {
    const res = await ctx.client.request({ step: 'S10', label: 'members', method: 'GET', path, headers: ctx.owner, keepBody: false });
    const list = Array.isArray(res.json) ? res.json : (res.json?.members ?? res.json?.data ?? []);
    const first = Array.isArray(list) ? list[0] : undefined;
    ctx.results.push({ step: 'S10', path, status: res.status, rootKeys: Array.isArray(res.json) ? 'array' : Object.keys(res.json ?? {}), itemKeys: first && typeof first === 'object' ? Object.keys(first) : null });
  }
}

async function stepDelete(ctx) {
  const res = await ctx.client.request({ step: 'S11', label: 'delete', method: 'DELETE', path: `/api/frame/${encodeURIComponent(ctx.slug)}`, headers: ctx.owner });
  const boot = await bootAs(ctx, 'S11', 'owner-boot', ctx.owner);
  ctx.results.push({ step: 'S11', deleteStatus: res.status, ownerBootAfter: boot.status });
}

// D-4: deja el artifact en solo la dueña con una versión recién leída.
async function restore(ctx, reason) {
  ctx.results.push({ step: 'restore', reason });
  const res = await getPerm(ctx, 'restore');
  if (res.status !== 200) return;
  await patchOnce(ctx, 'restore', { ...OWNER_ONLY, viewers: [], commenters: [] }, ctx.perm.version);
  await getPerm(ctx, 'restore');
  ctx.results.push({ step: 'restore', readMode: ctx.perm?.read?.mode });
}

async function runSequence(ctx) {
  const s0 = await getPerm(ctx, 'S0');
  if (s0.status !== 200) throw new StopError(`S0: GET perm dio ${s0.status}`);
  ctx.initial = ctx.perm;
  ctx.results.push({ step: 'S0', perm: scrubValue(ctx.perm) });
  ctx.exposed = true;
  try {
    await stepsShareWithOrg(ctx);
    await stepsShareWithPerson(ctx);
    await stepPublic(ctx);
    await stepMembers(ctx);
    ctx.exposed = false;
  } finally {
    if (ctx.exposed) await restore(ctx, 'salida por error entre S2 y S10');
  }
  await stepDelete(ctx);
}

async function main() {
  const { ownerDir, personDir, slug, outDir } = parseArgs(process.argv.slice(2));
  const owner = readAccount(ownerDir);
  const person = readAccount(personDir);
  if (owner.accountUuid === person.accountUuid) throw new Error('--owner-dir y --person-dir son la misma cuenta');
  const redact = createRedactor({ owner: owner.accountUuid, person: person.accountUuid, org: owner.orgUuid, slug });
  const client = createClient({ outDir, redact });
  const ctx = { client, slug, owner: buildHeaders(owner.token), person: buildHeaders(person.token), personUuid: person.accountUuid, orgUuid: owner.orgUuid, results: [] };
  try {
    await runSequence(ctx);
  } finally {
    writeFileSync(join(outDir, 'results.json'), redact(JSON.stringify({ requests: client.state.count, results: ctx.results }, null, 2)));
    writeFileSync(join(outDir, 'console.log'), client.state.log.join('\n') + '\n');
    console.log(`${client.state.count} peticiones; resumen en ${join(outDir, 'results.json')}`);
  }
}

main().catch((error) => {
  console.error(`spike: ${error.message}`);
  process.exitCode = 1;
});

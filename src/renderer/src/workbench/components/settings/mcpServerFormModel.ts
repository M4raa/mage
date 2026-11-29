import { localized, type LocalizedText } from '@shared/i18n/localizedText';
import {
  MCP_PROVIDER_FAMILIES,
  mcpFamilyOf,
  mcpScopeKey,
  mcpTargetFor,
  validateServerDraft,
  type McpCommonMutation,
  type McpInventoryRow,
  type McpKeyValueDraft,
  type McpProviderFamily,
  type McpRevealedSecrets,
  type McpScope,
  type McpServerDraft,
  type McpWriteResult,
} from '@shared/mcp';

// Lógica pura del formulario de un servidor común (el detalle de la lista de Servidores): el borrador, «Dónde se carga»,
// la validación y el guardado en dos operaciones. Los valores de `env` y `headers` guardados llegan ENMASCARADOS
// (`value: null`): se conservan si no se tocan, se sustituyen si se escribe uno y solo se ven tras «Mostrar».

// «Dónde se carga»: todos los compatibles, o solo los destinos elegidos. Lo comparten los comunes y las extensiones.
export interface ScopeDraft {
  readonly scopeAll: boolean;
  readonly scopePicked: readonly string[];
}

// Todo lo que el formulario edita. Se compara por JSON para saber si el registro cambió por fuera: solo datos planos.
export interface ServerFormDraft extends ScopeDraft {
  readonly server: McpServerDraft;
  // Ya se pidieron los valores guardados con «Mostrar valores».
  readonly revealed: boolean;
}

const NEW_SERVER: McpServerDraft = { name: '', transport: 'stdio', command: '', argsText: '', url: '', env: [], headers: [] };

export function serverFormDraft(row: McpInventoryRow | null): ServerFormDraft {
  const scope = row?.onlyIn ?? null;
  const scopeFields = { revealed: false, scopeAll: scope === null, scopePicked: scope ?? [] };
  if (row === null) return { server: NEW_SERVER, ...scopeFields };
  const common = row.common;
  const server: McpServerDraft = {
    name: row.name,
    transport: common?.transport ?? row.transport,
    command: common?.command ?? '',
    argsText: (common?.args ?? []).join('\n'),
    url: common?.url ?? '',
    env: row.envKeys.map((key) => ({ key, value: null })),
    headers: row.headerKeys.map((key) => ({ key, value: null })),
  };
  return { server, ...scopeFields };
}

function withRevealed(entries: readonly McpKeyValueDraft[], values: Readonly<Record<string, string>>): readonly McpKeyValueDraft[] {
  return entries.map((entry) => (entry.value === null && entry.key in values ? { ...entry, value: values[entry.key] ?? null } : entry));
}

// Rellena los valores enmascarados con los que devolvió «Mostrar». Los que no vinieron siguen enmascarados.
export function applyRevealed(draft: ServerFormDraft, secrets: McpRevealedSecrets): ServerFormDraft {
  const server = { ...draft.server, env: withRevealed(draft.server.env, secrets.env), headers: withRevealed(draft.server.headers, secrets.headers) };
  return { ...draft, server, revealed: true };
}

export function scopeOfDraft(draft: ScopeDraft): McpScope {
  return draft.scopeAll ? null : draft.scopePicked;
}

// Dos «Solo en…» son el mismo si cargan en los mismos destinos, da igual el orden; `null` (todos) solo iguala a `null`.
export function sameScope(a: McpScope, b: McpScope): boolean {
  if (a === null || b === null) return a === b;
  return a.length === b.length && a.every((key) => b.includes(key));
}

export function toggleTarget(picked: readonly string[], key: string): readonly string[] {
  return picked.includes(key) ? picked.filter((item) => item !== key) : [...picked, key];
}

// Un destino de «Dónde se carga»: una familia de proveedor (todas sus cuentas) o, bajo Claude o Codex, una cuenta.
export interface ScopeTarget {
  readonly key: string;
  readonly family: McpProviderFamily;
  readonly accountAlias: string | null;
  readonly indent: boolean;
}

export interface ScopeAccount {
  readonly id: string;
  readonly alias: string;
  readonly providerId: string;
}

// Las cuentas de cada familia van bajo ella; las de una familia sin cuentas elegibles (agy) no salen. Main aplica el
// mismo criterio al lanzar (`mcpTargetFor`).
export function scopeTargets(accounts: readonly ScopeAccount[]): readonly ScopeTarget[] {
  return MCP_PROVIDER_FAMILIES.flatMap((family) => {
    const head: ScopeTarget = { key: mcpScopeKey(family), family, accountAlias: null, indent: false };
    if (mcpTargetFor(family, '').accountId === null) return [head];
    const own = accounts.filter((account) => mcpFamilyOf(account.providerId) === family);
    return [head, ...own.map((account) => ({ key: mcpScopeKey(family, account.id), family, accountAlias: account.alias, indent: true }))];
  });
}

// Un destino sin marcar equivale a desactivarlo: main no admite una lista vacía, así que se dice antes de guardar.
export function validateServerForm(draft: ServerFormDraft): LocalizedText | null {
  const problem = validateServerDraft(draft.server);
  if (problem !== null) return problem;
  return draft.scopeAll || draft.scopePicked.length > 0 ? null : localized('mcp.scope.emptyError');
}

export interface MutationDeps {
  readonly mutate: (mutation: McpCommonMutation) => Promise<McpWriteResult>;
  readonly render: (message: LocalizedText) => string;
}

// Aplica una mutación de los comunes. `stale` (el fichero cambió por fuera) es un error con su mensaje, para que el
// detalle lo enseñe en el pie: no se silencia.
export async function runMutation(deps: MutationDeps, mutation: McpCommonMutation): Promise<void> {
  const result: McpWriteResult = await deps.mutate(mutation);
  if (result.status === 'stale') throw new Error(deps.render(result.message));
}

// Guarda el formulario: el servidor y, si cambió, su «Dónde se carga». Son dos operaciones sobre el mismo fichero:
// main renombra también el «Solo en…» al renombrar, así que el segundo paso usa el nombre nuevo. Devuelve ese nombre.
export async function saveServerForm(deps: MutationDeps, original: McpInventoryRow | null, draft: ServerFormDraft): Promise<string> {
  const name = draft.server.name.trim();
  await runMutation(deps, { op: 'upsert', originalName: original?.name ?? null, draft: draft.server });
  const scope = scopeOfDraft(draft);
  if (!sameScope(original?.onlyIn ?? null, scope)) await runMutation(deps, { op: 'setOnlyIn', name, onlyIn: scope });
  return name;
}

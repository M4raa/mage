import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import type { McpAgyCleanup, McpAgyCleanupResult } from '@shared/mcp';
import { localized, UserFacingError } from '@shared/i18n/localizedText';
import { writeAtomicIfUnchanged, type AtomicWriteDeps } from '../os/atomicFile';

// Las pestañas de agy reciben los MCP de Mage por sesión (`session/new.mcpServers`). Lo que una versión anterior
// exportó al `mcp_config.json` REAL de agy («Sincronizar con agy», en claro y con los valores de la bóveda) se queda
// allí: se ofrece UNA vez quitarlo, nombrando solo lo que exportó Mage (la lista vive en su `agy-sync.json`, no en
// el fichero de agy). Sin la confirmación del usuario el fichero no se toca; lo que no exportó Mage nunca se ofrece.
// Contestada la oferta (quitar o dejar), la lista se vacía y no vuelve a salir.

const STATE = z.object({ exported: z.array(z.string()).catch([]) }).passthrough();
const UTF8_BOM = /^﻿/;

export interface AgyExportCleanupDeps {
  readonly configPath: string; // mcp_config.json real de agy
  readonly statePath: string; // agy-sync.json de Mage: lo que exportó
  readonly backupDir: string;
  readonly fs: AtomicWriteDeps & { readonly mkdir: (path: string) => void };
  readonly now: () => Date;
  readonly warn: (message: string) => void;
}

export class AgyExportCleanup {
  constructor(private readonly deps: AgyExportCleanupDeps) {}

  // Lo que se ofrece quitar, o null si no hay nada (sin lista, sin fichero o ya fuera de él).
  pending(): McpAgyCleanup | null {
    const exported = this.exported();
    if (exported.length === 0) return null;
    const text = this.readText(this.deps.configPath);
    const names = exportedStillThere(text, exported);
    return names.length === 0 ? null : { path: this.deps.configPath, names, expected: fingerprint(text) };
  }

  // `expected` es la huella de la oferta: si el fichero cambió desde entonces no se toca y se dice.
  answer(decision: { readonly remove: boolean; readonly expected: string | null }): McpAgyCleanupResult {
    if (!decision.remove) return this.forget(null);
    const text = this.readText(this.deps.configPath);
    if (text === null || fingerprint(text) !== decision.expected) return { status: 'stale', message: localized('mcp.main.agyConfigChangedSincePreview') };
    const root = parseAgyRoot(text);
    const servers = isRecord(root.mcpServers) ? root.mcpServers : {};
    const mine = new Set(this.exported());
    const kept = Object.fromEntries(Object.entries(servers).filter(([name]) => !mine.has(name)));
    const backupPath = this.backup(text);
    const written = writeAtomicIfUnchanged(this.deps.fs, this.deps.configPath, `${JSON.stringify({ ...root, mcpServers: kept }, null, 2)}\n`, text);
    if (written.status === 'stale') return { status: 'stale', message: localized('mcp.main.agyConfigWrittenDuringSync') };
    return this.forget(backupPath);
  }

  // Estado ilegible = sin lista: lo exportado pasa a tratarse como ajeno, que es el lado que no borra nada de agy.
  private exported(): readonly string[] {
    const text = this.readText(this.deps.statePath);
    if (text === null) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (error) {
      this.deps.warn(`agy-sync.json ilegible: no se ofrece limpiar el mcp_config.json de agy (${error instanceof Error ? error.message : String(error)})`);
      return [];
    }
    const state = STATE.safeParse(parsed);
    if (!state.success) this.deps.warn('agy-sync.json con forma inesperada: no se ofrece limpiar el mcp_config.json de agy');
    return state.success ? state.data.exported : [];
  }

  private forget(backupPath: string | null): McpAgyCleanupResult {
    this.deps.fs.mkdir(dirname(this.deps.statePath));
    this.deps.fs.writeFile(this.deps.statePath, `${JSON.stringify({ exported: [] }, null, 2)}\n`);
    return { status: 'done', backupPath };
  }

  private backup(text: string): string {
    this.deps.fs.mkdir(this.deps.backupDir);
    const path = join(this.deps.backupDir, `mcp_config-${this.deps.now().toISOString().replace(/[:.]/g, '-')}.json`);
    this.deps.fs.writeFile(path, text);
    return path;
  }

  private readText(path: string): string | null {
    return this.deps.fs.exists(path) ? this.deps.fs.readFile(path) : null;
  }
}

// Los exportados que siguen en el fichero, en el orden de la lista. Un fichero ausente o vacío no tiene ninguno.
function exportedStillThere(text: string | null, exported: readonly string[]): readonly string[] {
  if (text === null || text.replace(UTF8_BOM, '').trim().length === 0) return [];
  const root = parseAgyRoot(text);
  const servers = isRecord(root.mcpServers) ? root.mcpServers : {};
  return exported.filter((name) => Object.hasOwn(servers, name));
}

// Un fichero que no se entiende LANZA (escribir sobre él es como se pierde configuración ajena). Solo el tamaño: el
// mensaje de `JSON.parse` en V8 cita un trozo del fichero, y ahí puede ir un valor en claro.
function parseAgyRoot(text: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(UTF8_BOM, ''));
  } catch {
    throw new UserFacingError(localized('errors.config.agyConfigInvalidJson', { length: String(text.length) }));
  }
  if (!isRecord(parsed)) throw new UserFacingError(localized('errors.config.agyConfigNotObject', { length: String(text.length) }));
  return parsed;
}

function fingerprint(text: string | null): string | null {
  return text === null ? null : createHash('sha256').update(text).digest('hex');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

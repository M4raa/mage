import { localized, UserFacingError } from '@shared/i18n/localizedText';
import type { ClaudeCliStatus } from '@shared/ipc';
import type { ClaudeBinary } from './claudeBinaryResolver';
import { parseClaudeVersion } from './claudeVersion';

// Salud de un CLI de agente: hay binario y su `--version` contesta con una versión. La de Claude Code se mide al
// arrancar Mage y cuando el usuario pulsa «Volver a comprobar»; crear una sesión de Claude consulta lo medido en vez de
// lanzar a ciegas. agy y Codex pasan por la misma regla (`agentDetection.ts`).

// Cuánto de una salida sin versión se cita en el motivo.
const OUTPUT_IN_DETAIL_MAX = 200;

const MISSING = { state: 'missing' } as const;

// El binario encontrado: su ruta y lo que cada CLI quiera llevar con ella (Claude, de dónde sale).
export interface CliBinary {
  readonly path: string;
}

export type CliHealth<B extends CliBinary> =
  | (B & { readonly state: 'ok'; readonly version: string })
  | { readonly state: 'missing' }
  | (B & { readonly state: 'broken'; readonly detail: string });

export interface CliHealthDeps<B extends CliBinary> {
  readonly find: () => B | null;
  // stdout de `<binario> --version`; rechaza si el proceso falla o se pasa de plazo.
  readonly runVersion: (path: string) => Promise<string>;
}

export async function checkCliHealth<B extends CliBinary>(deps: CliHealthDeps<B>): Promise<CliHealth<B>> {
  const binary = deps.find();
  if (binary === null) return MISSING;
  let stdout: string;
  try {
    stdout = await deps.runVersion(binary.path);
  } catch (err) {
    return { state: 'broken', ...binary, detail: err instanceof Error ? err.message : String(err) };
  }
  const version = parseClaudeVersion(stdout);
  // El relleno que deja npm sin el paquete nativo arranca, pero no dice versión.
  if (version === null) return { state: 'broken', ...binary, detail: `--version: ${JSON.stringify(stdout.trim().slice(0, OUTPUT_IN_DETAIL_MAX))}` };
  return { state: 'ok', ...binary, version };
}

// El error con el que se rechaza lanzar una sesión de Claude; null si se puede.
export function claudeCliLaunchError(status: ClaudeCliStatus): UserFacingError | null {
  if (status.state === 'ok') return null;
  if (status.state === 'missing') return new UserFacingError(localized('errors.os.claudeNotFound'));
  return new UserFacingError(localized('errors.os.claudeBroken', { path: status.path, detail: status.detail }));
}

export interface ClaudeCliMonitorDeps extends CliHealthDeps<ClaudeBinary> {
  // Olvida lo que se cacheó del binario anterior (la versión del User-Agent).
  readonly onRecheck: () => void;
}

export class ClaudeCliMonitor {
  private pending: Promise<ClaudeCliStatus> | null = null;
  private last: ClaudeCliStatus | null = null;
  private generation = 0;

  constructor(private readonly deps: ClaudeCliMonitorDeps) {}

  // La medida en curso o la última; la primera llamada la lanza.
  status(): Promise<ClaudeCliStatus> {
    this.pending ??= this.measure();
    return this.pending;
  }

  recheck(): Promise<ClaudeCliStatus> {
    this.deps.onRecheck();
    this.pending = this.measure();
    return this.pending;
  }

  // Síncrona, para el camino que lanza una sesión. Sin medida todavía (el arranque aún no acabó) solo se puede saber
  // si falta el binario; un binario roto lo dirá la medida.
  assertLaunchable(): void {
    const status = this.last ?? (this.deps.find() === null ? MISSING : null);
    if (status === null) return;
    const error = claudeCliLaunchError(status);
    if (error !== null) throw error;
  }

  // Una medida vieja que acaba tarde no pisa a la de un «Volver a comprobar» posterior; una que lanza no se queda
  // cacheada como respuesta para siempre.
  private measure(): Promise<ClaudeCliStatus> {
    const generation = ++this.generation;
    const measuring = checkCliHealth(this.deps).then((status: ClaudeCliStatus) => {
      if (generation === this.generation) this.last = status;
      return status;
    });
    measuring.catch(() => {
      if (this.pending === measuring) this.pending = null;
    });
    return measuring;
  }
}

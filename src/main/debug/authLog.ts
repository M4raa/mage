import { dirname } from 'node:path';
import type { LogLevel } from '@shared/debug';
import { REDACTED } from './redact';

// Log en disco de los eventos de sesión de las cuentas (inicio de sesión, refresco y cambios de estado), para poder
// medir cuándo y por qué «se pierde» un login. El `LogBus` vive solo en memoria y se pierde al cerrar Mage.
//
// SEGURIDAD: quien escribe aquí ya compone mensajes sin tokens, URLs, códigos ni emails. `scrubAuthLine` es una red
// de seguridad por encima, no el mecanismo: redacta lo que tenga forma de credencial aunque se cuele.

// Tope del fichero: al alcanzarlo se renombra a `.1` (pisando el anterior) y se empieza otro.
export const AUTH_LOG_MAX_BYTES = 1024 * 1024;
export const AUTH_LOG_FILE = 'auth.log';
const ROTATED_SUFFIX = '.1';
const HOME_MARK = '~';

// Formas de credencial: clave de Anthropic, JWT y cualquier tramo opaco largo (un token sin prefijo conocido).
const SK_ANT_PATTERN = /sk-ant-[A-Za-z0-9_-]+/g;
const JWT_PATTERN = /eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
const LONG_RUN_PATTERN = /[A-Za-z0-9_-]{40,}/g;

export interface AuthLogDeps {
  readonly appendFile: (path: string, text: string) => void;
  // Tamaño en bytes, o null si el fichero no existe.
  readonly fileSize: (path: string) => number | null;
  readonly rename: (from: string, to: string) => void;
  // Crea la carpeta (y sus padres) si falta.
  readonly mkdir: (dir: string) => void;
  readonly now: () => Date;
  readonly homeDir: string;
  readonly filePath: string;
  // Un fallo de disco no puede romper un login: se avisa y se sigue.
  readonly onWriteError: (err: unknown) => void;
}

export class AuthLog {
  constructor(private readonly deps: AuthLogDeps) {}

  write(level: LogLevel, message: string): void {
    const line = `${this.deps.now().toISOString()} ${level} ${scrubAuthLine(message, this.deps.homeDir)}\n`;
    try {
      this.deps.mkdir(dirname(this.deps.filePath));
      this.rotateIfFull();
      this.deps.appendFile(this.deps.filePath, line);
    } catch (err) {
      this.deps.onWriteError(err);
    }
  }

  private rotateIfFull(): void {
    const size = this.deps.fileSize(this.deps.filePath);
    if (size === null || size < AUTH_LOG_MAX_BYTES) return;
    this.deps.rename(this.deps.filePath, `${this.deps.filePath}${ROTATED_SUFFIX}`);
  }
}

// Quita del mensaje la carpeta del usuario (con `\` o con `/`, sin distinguir mayúsculas: Windows no lo hace) y
// redacta lo que tenga forma de credencial.
export function scrubAuthLine(message: string, homeDir: string): string {
  let out = message;
  if (homeDir.length > 0) {
    for (const variant of new Set([homeDir, homeDir.replace(/\\/g, '/')])) {
      out = out.replace(new RegExp(escapeRegExp(variant), 'gi'), HOME_MARK);
    }
  }
  return out.replace(SK_ANT_PATTERN, REDACTED).replace(JWT_PATTERN, REDACTED).replace(LONG_RUN_PATTERN, REDACTED);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

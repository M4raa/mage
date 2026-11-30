import { dirname } from 'node:path';
import type { LogLevel } from '@shared/debug';
import { renderForLog, UserFacingError } from '@shared/i18n/localizedText';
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
const NON_ERROR_LABEL = 'valor lanzado que no es un Error';

// Formas de credencial: clave de Anthropic, JWT, email (también con `%40`, como viaja en una URL) y cualquier tramo
// opaco largo (un token sin prefijo conocido). El tramo largo no empieza justo tras un `.`: así se respetan los
// nombres de carpeta de cuenta (`.claude-…`), que pueden ser largos y son lo que distingue una cuenta de otra.
const SK_ANT_PATTERN = /sk-ant-[A-Za-z0-9_-]+/g;
const JWT_PATTERN = /eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
const EMAIL_PATTERN = /[A-Za-z0-9._%+-]+(?:@|%40)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const LONG_RUN_PATTERN = /(?<![.A-Za-z0-9_-])[A-Za-z0-9_-]{40,}/g;

// El home solo se sustituye si lo que sigue lo cierra: un separador, una comilla, un espacio, `)` o el final. Sin
// esto, el home de `ana` se comería el comienzo de la carpeta de `anabel`.
const HOME_END_LOOKAHEAD = '(?=[\\\\/"\' )]|$)';
// Un home con menos caracteres útiles (`/`, `C:`, uno solo) sustituiría media línea sin proteger nada.
const MIN_HOME_SIGNIFICANT_CHARS = 2;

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

  // La rotación va aparte: un fichero que otro proceso tiene abierto no se puede renombrar (EBUSY en Windows), pero
  // sí se puede seguir añadiendo a él. Se avisa y la línea se escribe igualmente en el fichero actual.
  private rotateIfFull(): void {
    try {
      const size = this.deps.fileSize(this.deps.filePath);
      if (size === null || size < AUTH_LOG_MAX_BYTES) return;
      this.deps.rename(this.deps.filePath, `${this.deps.filePath}${ROTATED_SUFFIX}`);
    } catch (err) {
      this.deps.onWriteError(err);
    }
  }
}

// Quita del mensaje la carpeta del usuario y redacta lo que tenga forma de credencial.
export function scrubAuthLine(message: string, homeDir: string): string {
  return replaceHome(message, homeDir)
    .replace(SK_ANT_PATTERN, REDACTED)
    .replace(JWT_PATTERN, REDACTED)
    .replace(EMAIL_PATTERN, REDACTED)
    .replace(LONG_RUN_PATTERN, REDACTED);
}

// El home en sus tres formas (`\`, `/` y la `\\` que deja un JSON.stringify), sin distinguir mayúsculas: Windows no lo
// hace. Una sola pasada con alternación: ninguna forma se aplica sobre el resultado de otra.
function replaceHome(message: string, homeDir: string): string {
  if (homeDir.replace(/[\\/:]/g, '').length < MIN_HOME_SIGNIFICANT_CHARS) return message;
  const forwardSlashes = homeDir.replace(/\\/g, '/');
  const jsonEscaped = homeDir.replace(/\\/g, '\\\\');
  const alternatives = [...new Set([jsonEscaped, homeDir, forwardSlashes])].map(escapeRegExp).join('|');
  return message.replace(new RegExp(`(?:${alternatives})${HOME_END_LOOKAHEAD}`, 'gi'), HOME_MARK);
}

// Qué decir de un error que no es de Mage: solo su nombre y, si lo tiene, su código. Su `message` puede citar una URL con
// el email del usuario, una ruta o un trozo de respuesta. El texto de un `UserFacingError` sí es de Mage y se escribe.
export function describeErrorForAuthLog(err: unknown): string {
  if (err instanceof UserFacingError) return renderForLog(err.localized);
  if (!(err instanceof Error)) return NON_ERROR_LABEL;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' || typeof code === 'number' ? `${err.name} ${code}` : err.name;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

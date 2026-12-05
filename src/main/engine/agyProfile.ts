import { join } from 'node:path';
import { EMPTY_AGY_COMMAND_RULES, type AgyCommandRules } from '@shared/agyRules';

// Perfil propio (`USERPROFILE`) con el que Mage lanza agy: uno por cuenta de agy por clave y uno para la suscripcion,
// asi las reglas de Mage nunca tocan el settings.json de agy del usuario. Medido en agy 1.2.14 (`node spike/agy-spike.mjs --permissions`, `--persistent` y
// `--profile`):
//   - agy resuelve su casa por `USERPROFILE` y crea ahi `.gemini/antigravity-cli/` (en 1.5.24, `agy acp` acepta
//     ademas `--gemini-dir <ruta absoluta>`, que Mage aun no usa; los demas subcomandos no lo aceptan);
//   - su login de suscripcion NO vive ahi: en un perfil aislado sin `modelProvider` sigue autenticado
//     (`/usage` trae sus cuotas); con `modelProvider: "gemini"` y `GEMINI_API_KEY` pasa a modo clave y
//     NO cae a la suscripcion;
//   - escribir en la carpeta de trabajo NO lleva regla: por ACP basta el `cwd` de `session/new` (medido en 1.5.19) y lo
//     decide el modo de la pestaña. Una regla `write_file(<cwd>)` haria que agy escribiera sin preguntar en el modo que
//     pregunta. (En 1.2.14 headless, sin ACP, si hacia falta: no tenia a quien preguntar.);
//   - leer FUERA del workspace se deniega salvo `read_file(<dir>)`, que actua como prefijo de ruta. OJO: la
//     regla tiene que llevar la ruta LARGA: con la forma 8.3 de Windows no casa. Quien llama pasa rutas ya
//     resueltas con `realpathSync.native`;
//   - para llamar a una tool MCP agy lee antes su esquema en `<perfil>/.gemini/antigravity-cli/mcp/` con
//     view_file: sin `read_file(<esa carpeta>)` se deniega (y la llamada en si pide `mcp(<srv>/<tool>)`,
//     que llega en `extra` desde el dialogo de comandos; `mcp(<srv>/*)` vale para todas, `--mcp-rules`);
//   - las reglas se leen SOLO al lanzar: que dos pestañas compartan el fichero no les cambia nada a mitad.
// Lo que se enlaza en el perfil (`.gemini/config`, `.ssh`…) lo hace agyProfileLinks.ts.

const SETTINGS_PARTS = ['.gemini', 'antigravity-cli'] as const;
const SETTINGS_FILE = 'settings.json';
const MCP_SCHEMAS_DIR = 'mcp';
const GEMINI_PROVIDER = 'gemini';

// Reglas que se suman a las imprescindibles, ya en el formato de agy (`command(<linea exacta>)` y
// `mcp(<servidor>/<tool>)`).
export type AgyProfileRules = AgyCommandRules;

export const NO_EXTRA_RULES: AgyProfileRules = EMPTY_AGY_COMMAND_RULES;

export type AgyProfileMode = 'api-key' | 'subscription';

// Entorno que hace que agy guarde el token de la suscripcion en un FICHERO del perfil (`USERPROFILE`) en vez de en el
// Administrador de credenciales de Windows, que es global y deja una sola cuenta. MEDIDO en agy 1.3.1
// (`spike/agy-login-spike.mjs`): con cualquiera de `SSH_CONNECTION`, `SSH_CLIENT` o `SSH_TTY` detecta «sesion SSH» y
// usa «file-based token storage» (con `SSH_CONNECTION`, re-medido en 1.5.24). Es un detalle del CLI: por eso Mage se niega a lanzar una cuenta de este tipo si su
// perfil no tiene el fichero de token (sin la variable caeria, sin avisar, a la cuenta global).
export const AGY_FILE_TOKEN_ENV: Readonly<Record<string, string>> = { SSH_CONNECTION: '127.0.0.1 22 127.0.0.1 22' };

export interface AgyProfileSettingsInput {
  readonly mode: AgyProfileMode;
  readonly profileDir: string; // ruta LARGA del perfil
  readonly extra?: AgyProfileRules;
}

// El settings.json del CLI en un perfil de Mage. Solo la cuenta por clave lleva `modelProvider`: sin el,
// agy usa su login de suscripcion.
export function agyProfileSettings(input: AgyProfileSettingsInput): Record<string, unknown> {
  if (input.profileDir.trim().length === 0) throw new Error(`Perfil de agy vacio: ${JSON.stringify(input.profileDir)}`);
  const extra = input.extra ?? NO_EXTRA_RULES;
  const mcpSchemas = join(input.profileDir, ...SETTINGS_PARTS, MCP_SCHEMAS_DIR);
  const permissions = { allow: [`read_file(${mcpSchemas})`, ...extra.allow], deny: [...extra.deny] };
  return input.mode === 'api-key' ? { modelProvider: GEMINI_PROVIDER, permissions } : { permissions };
}

export interface AgyProfileFs {
  readonly mkdir: (path: string) => void;
  readonly writeFile: (path: string, content: string) => void;
}

// Escribe el settings.json del perfil. Se reescribe en CADA lanzamiento: las reglas del usuario pueden haber
// cambiado, y el fichero es de Mage (nunca el del usuario: el perfil vive en la carpeta de Mage).
export function writeAgyProfileSettings(fs: AgyProfileFs, profileDir: string, settings: Record<string, unknown>): string {
  const dir = join(profileDir, ...SETTINGS_PARTS);
  fs.mkdir(dir);
  const path = join(dir, SETTINGS_FILE);
  fs.writeFile(path, `${JSON.stringify(settings, null, 2)}\n`);
  return path;
}

import { isAbsolute, join } from 'node:path';
import { EMPTY_AGY_COMMAND_RULES, type AgyCommandRules } from '@shared/agyRules';

// Carpeta de cuenta propia con la que Mage lanza agy: una por cuenta de agy y una para la suscripcion por defecto, asi
// las reglas de Mage nunca tocan el settings.json de agy del usuario. `agy acp` la recibe por `--gemini-dir` y los demas
// subcomandos como `USERPROFILE` (ver agyProfileLaunch). Medido en agy 1.2.14 (`node spike/agy-spike.mjs --permissions`,
// `--persistent` y `--profile`):
//   - agy crea en su carpeta `.gemini/antigravity-cli/` (la de la casa, o la de `--gemini-dir` en 1.5.24);
//   - su login de suscripcion NO vive ahi: en un perfil aislado sin `modelProvider` sigue autenticado
//     (`/usage` trae sus cuotas); con `modelProvider: "gemini"` y `GEMINI_API_KEY` pasa a modo clave y
//     NO cae a la suscripcion;
//   - escribir en la carpeta de trabajo NO lleva regla: por ACP basta el `cwd` de `session/new` (medido en 1.5.19) y lo
//     decide el modo de la pestaña. Una regla `write_file(<cwd>)` haria que agy escribiera sin preguntar en el modo que
//     pregunta. (En 1.2.14 headless, sin ACP, si hacia falta: no tenia a quien preguntar.);
//   - leer FUERA del workspace se deniega salvo `read_file(<dir>)`, que actua como prefijo de ruta. OJO: la
//     regla tiene que llevar la ruta LARGA: con la forma 8.3 de Windows no casa. Quien llama pasa rutas ya
//     resueltas con `realpathSync.native`;
//   - para llamar a una tool MCP agy leia antes su esquema en `<perfil>/.gemini/antigravity-cli/mcp/` con
//     view_file y sin `read_file(<esa carpeta>)` se denegaba; la llamada en si pedia `mcp(<srv>/<tool>)`
//     (`mcp(<srv>/*)` para todas, `--mcp-rules`);
//   - las reglas se leen SOLO al lanzar: que dos pestañas compartan el fichero no les cambia nada a mitad.
// Por ACP (`agy acp`, 1.5.25) agy NO aplica las reglas de este fichero (medido con un turno: `command(<linea>)` exacta y
// pregunta igual; su log no dice que las cargue) y para llamar a una tool MCP no pide leer su esquema: pide permiso por
// la tool (medido). Los «Comandos de agy» (comandos y reglas MCP) y la lectura de las carpetas de Mage los aplica el
// adapter (agyAdapter.ts).
// En la carpeta de cuenta no se enlaza nada de la casa del usuario: `agy acp` corre con la casa real.

const SETTINGS_PARTS = ['.gemini', 'antigravity-cli'] as const;
// Donde agy lee las skills con `--gemini-dir <carpeta>\.gemini` (medido en 1.5.24) y donde Mage deja sus copias.
export const AGY_SKILLS_PARTS = ['.agents', 'skills'] as const;
const SETTINGS_FILE = 'settings.json';
// Donde agy guarda los esquemas de las herramientas MCP (bajo la carpeta de cuenta).
export const AGY_MCP_SCHEMAS_PARTS = [...SETTINGS_PARTS, 'mcp'] as const;
const GEMINI_PROVIDER = 'gemini';

// Reglas del usuario, ya en el formato de agy (`command(<linea exacta>)` y
// `mcp(<servidor>/<tool>)`).
export type AgyProfileRules = AgyCommandRules;

export const NO_EXTRA_RULES: AgyProfileRules = EMPTY_AGY_COMMAND_RULES;

export type AgyProfileMode = 'api-key' | 'subscription';

// Entorno que hace que agy guarde el token de la suscripcion en un FICHERO de la carpeta de cuenta en vez de en el
// Administrador de credenciales de Windows, que es global y deja una sola cuenta. MEDIDO en agy 1.5.24: con
// `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1` usa el fichero (log «… because AGY_CLI_FORCE_FILE_TOKEN_STORAGE is set») y,
// con la carpeta vacia, pide login en vez de caer a la cuenta global; `=0` lo desactiva. A diferencia de fingir
// `SSH_CONNECTION` (lo que se usaba antes), no hace creer a git, ssh ni a las terminales del agente que estan en una
// sesion SSH: la variable llega a todo lo que lanza agy y solo la lee agy. Mage se niega igualmente a lanzar una cuenta
// de este tipo si su carpeta no tiene el fichero de token: el error es suyo y claro.
export const AGY_FILE_TOKEN_ENV: Readonly<Record<string, string>> = { AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' };

// La carpeta de configuracion de agy dentro de la carpeta de cuenta (la que agy crea en la casa del usuario).
const GEMINI_DIR = '.gemini';

// `acp` es el unico subcomando que acepta `--gemini-dir` (medido en 1.5.24: `usage` y `mcp list` lo rechazan).
export type AgySubcommand = 'acp' | 'other';

export interface AgyProfileLaunchInput {
  readonly profileDir: string; // absoluta
  readonly home: string; // la casa real del usuario
  readonly fileToken: boolean; // cuenta de suscripcion con su login en el perfil
}

export interface AgyProfileLaunch {
  readonly args: readonly string[]; // van detras del subcomando
  readonly env: Readonly<Record<string, string>>; // se suman al entorno ya saneado
}

// Como se lanza agy con una carpeta de cuenta de Mage. `agy acp` corre con la casa REAL del usuario (su `.ssh`, su
// `.gitconfig`, lo que usen los comandos del agente) y la carpeta de cuenta por `--gemini-dir`, como
// `CLAUDE_CONFIG_DIR` en Claude: medido en 1.5.24, autentica con el token de esa carpeta, lee de ella su
// `settings.json` y no escribe nada en la casa. La ruta tiene que ser absoluta: una relativa cae, sin avisar, a la
// carpeta real del usuario. Los demas subcomandos no aceptan la bandera y siguen con la carpeta como casa
// (`USERPROFILE`); no ejecutan comandos del agente, asi que esa casa falsa no estorba.
export function agyProfileLaunch(subcommand: AgySubcommand, input: AgyProfileLaunchInput): AgyProfileLaunch {
  if (input.profileDir.trim().length === 0 || !isAbsolute(input.profileDir)) {
    throw new Error(`Carpeta de cuenta de agy no absoluta: ${JSON.stringify(input.profileDir)}`);
  }
  const token = input.fileToken ? AGY_FILE_TOKEN_ENV : {};
  if (subcommand === 'acp') return { args: ['--gemini-dir', join(input.profileDir, GEMINI_DIR)], env: { ...token } };
  return { args: [], env: { USERPROFILE: input.profileDir, HOME: input.home, ...token } };
}

export interface AgyProfileSettingsInput {
  readonly mode: AgyProfileMode;
  readonly profileDir: string; // ruta LARGA del perfil
  readonly extra?: AgyProfileRules;
}

// El settings.json del CLI en un perfil de Mage. Solo la cuenta por clave lleva `modelProvider`: sin el,
// agy usa su login de suscripcion. Las reglas son solo las del usuario: agy por ACP no las aplica (las aplica el adapter),
// pero se dejan para el agy que se use fuera de Mage con esta carpeta.
export function agyProfileSettings(input: AgyProfileSettingsInput): Record<string, unknown> {
  if (input.profileDir.trim().length === 0) throw new Error(`Perfil de agy vacio: ${JSON.stringify(input.profileDir)}`);
  const extra = input.extra ?? NO_EXTRA_RULES;
  const permissions = { allow: [...extra.allow], deny: [...extra.deny] };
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

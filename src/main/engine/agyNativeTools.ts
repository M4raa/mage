import type { ToolUse } from '@shared/events';

// Herramientas NATIVAS de agy (nombre y argumentos tal como los da) → las de Mage, para que la tarjeta, el diff y el panel
// de Ficheros las traten como las de Claude. Una sola traducción para los dos caminos: el `tool_call` de ACP en vivo y el
// paso de herramienta de su historial SQLite al reabrir.
// Medido en agy 1.5.29: `read_file {Path}`, `write_file {Content, Overwrite, Path}` (`Overwrite` es true también al
// crear, así que no dice si el fichero existía), `edit_file {Path, Target, Replacement}` y
// `run_command {CommandLine, WaitMsBeforeAsync}`. ver docs/arquitectura/motor.md#invariantes-y-trampas

export type AgyMappedTool = Pick<ToolUse, 'toolName' | 'input'>;

type Args = Readonly<Record<string, unknown>>;

// agy da la MISMA ruta de Windows en tres formas dentro de un `toolCallId` (`C:\x`, `C:/x` y `/C:/x`). Solo se toca el
// patron de unidad de Windows: una ruta POSIX se queda como esta.
const WINDOWS_DRIVE_PATH = /^\/?[A-Za-z]:[\\/]/;

export function normalizeAcpPath(path: string): string {
  if (!WINDOWS_DRIVE_PATH.test(path)) return path;
  return path.replace(/^\//, '').replace(/\//g, '\\');
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function pathArg(args: Args): string | null {
  const path = text(args.Path);
  return path === null ? null : normalizeAcpPath(path);
}

function readFile(args: Args): AgyMappedTool | null {
  const filePath = pathArg(args);
  return filePath === null ? null : { toolName: 'Read', input: { file_path: filePath } };
}

// Un `write_file` es un fichero escrito entero: «Creado», como el `Write` de Claude.
function writeFile(args: Args): AgyMappedTool | null {
  const filePath = pathArg(args);
  if (filePath === null || typeof args.Content !== 'string') return null;
  return { toolName: 'Write', input: { file_path: filePath, content: args.Content } };
}

// `Replacement` vacío es borrar el texto: vale como cadena vacía, pero el `Target` tiene que existir.
function editFile(args: Args): AgyMappedTool | null {
  const filePath = pathArg(args);
  const target = text(args.Target);
  if (filePath === null || target === null || typeof args.Replacement !== 'string') return null;
  return { toolName: 'Edit', input: { file_path: filePath, old_string: target, new_string: args.Replacement } };
}

function runCommand(args: Args): AgyMappedTool | null {
  const command = text(args.CommandLine);
  if (command === null) return null;
  const description = text(args.toolSummary);
  return { toolName: 'Bash', input: { command, ...(description === null ? {} : { description }) } };
}

const TRANSLATORS: ReadonlyMap<string, (args: Args) => AgyMappedTool | null> = new Map([
  ['read_file', readFile],
  ['write_file', writeFile],
  ['edit_file', editFile],
  ['run_command', runCommand],
]);

// La herramienta de Mage de una nativa de agy, o null si el nombre no se conoce o le faltan argumentos (quien llama
// conserva entonces lo de siempre).
export function agyNativeTool(name: string, args: Args): AgyMappedTool | null {
  return TRANSLATORS.get(name)?.(args) ?? null;
}

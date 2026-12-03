import { basename, isAbsolute, relative, resolve } from 'node:path';
import type { ProjectFileContent, ProjectFileMedia, ProjectFileSheet } from '@shared/ipc';
import { localized, UserFacingError } from '@shared/i18n/localizedText';
import { resolvedPath } from '../os/resolvedPath';
import { MAX_MEDIA_BYTES, mediaMimeOf } from './mediaProtocol';
import { assertSheetIndex, isWorkbookName, MAX_XLSX_BYTES, readXlsx } from './xlsxReader';

const PDF_MIME = 'application/pdf';

// Lectura y escritura de un fichero que el agente ha creado DENTRO de la carpeta de la conversacion
// (2.10, panel "Ficheros"). Es la primera vez que el renderer puede escribir un fichero cualquiera del
// proyecto, asi que la frontera es lo importante de este modulo:
//
//  1. La ruta se valida contra la carpeta de la conversacion (`cwd`) y solo se acepta si esta DENTRO,
//     o si `isAllowedOutsideCwd` la reconoce (los PLANES: el CLI los escribe en `<configDir>/plans`,
//     que no esta bajo el cwd de nadie — reporte del usuario, "¿como es que sale fuera del sitio?").
//     ALCANCE REAL de esa guarda (auditoria B.5): protege contra un `file_path` raro venido del CLI,
//     que es de donde sale la ruta en el panel. NO protege contra un renderer comprometido: el `cwd`
//     viaja en el MISMO payload IPC que el `path`, asi que quien pueda falsear uno falsea el otro y la
//     comparacion le sale a favor. Cerrar tambien esa mitad exige cruzar el `cwd` en el handler contra
//     `isFolderTrusted` —y eso pide un `accountDir` que hoy no viaja en los parametros—.
//     Se compara con `relative()` sobre rutas RESUELTAS, no con un
//     `startsWith` de cadenas: "C:\proj-otro" empieza por "C:\proj" y no esta dentro de el.
//     Quien decide esa segunda raiz es MAIN (con su whitelisting por patron), nunca un parametro que
//     venga del renderer: si la raiz viajara por IPC, el limite lo pondria justo quien debe respetarlo.
//  2. La escritura es un COMPARE-AND-SWAP por mtime, igual que la config compartida: si el fichero
//     cambio en disco desde que el panel lo leyo (lo reescribio el agente, o el usuario en su editor),
//     se rechaza en vez de pisarlo. Perder el trabajo del otro en silencio es el peor final posible.
//  3. Se limita el TAMANO de lectura: el panel es para planes y notas, y cargar un volcado de 200 MB
//     en el renderer lo congela. Un fichero mas grande se dice, no se trunca a medias en silencio.

export const MAX_PROJECT_FILE_BYTES = 2 * 1024 * 1024;

export interface ProjectFileDeps {
  // ¿Existe y es un fichero regular? Una carpeta, un FIFO, un socket o un dispositivo cuentan como «no existe».
  readonly isRegularFile: (path: string) => boolean;
  readonly readFile: (path: string) => string;
  readonly writeFile: (path: string, content: string) => void;
  // mtime en ms, o null si el fichero no existe. Es el testigo del compare-and-swap.
  readonly mtimeMs: (path: string) => number | null;
  readonly byteLength: (path: string) => number;
  // Rutas de FUERA del cwd que aun asi se abren (hoy: los planes del CLI en `<configDir>/plans`). Se
  // inyecta porque el whitelisting por patron vive en main, junto al resto de fronteras de IPC.
  readonly isAllowedOutsideCwd: (path: string) => boolean;
  // Rutas de fuera que el usuario APROBO en esta ejecucion (P-028, 15): la pregunta la hace main con
  // un dialogo nativo sobre la ruta que resolvio el mismo, nunca un flag que mande el renderer.
  readonly isApprovedOutside: (path: string) => boolean;
  // Rutas de fuera que una conversación de esta ejecución vio, creó o editó con una herramienta: las decide main con lo que
  // sale del CLI, y abrirlas no pregunta (el usuario ya vio al agente tocarlas). Nunca valen las de `NEVER_SERVED_FILE_NAMES`.
  readonly isTouchedByConversation: (path: string) => boolean;
  // ¿Hay un NUL en los primeros bytes del fichero? Entonces no es texto: no se lee como UTF-8 ni se enseña como tal.
  readonly isBinary: (path: string) => boolean;
  // Emite la URL con la que la interfaz pide un medio (imagen o PDF) al esquema propio; solo para rutas ya aprobadas.
  readonly issueMediaUrl: (realPath: string, mtimeMs: number) => string;
  // Páginas de un PDF, o null si no se pueden contar.
  readonly countPages: (path: string) => number | null;
  // Los bytes de un fichero, para el libro XLSX (zip): no se pueden leer como texto.
  readonly readBytes: (path: string) => Uint8Array;
}

// Nombres que nunca se sirven ni se aprueban, se pregunte lo que se pregunte: son las credenciales y el estado
// (`oauthAccount`, `userID`) de una cuenta del CLI. Un clic de más en el diálogo, o que el agente los haya leído, no
// puede sacarlos.
export const NEVER_SERVED_FILE_NAMES: ReadonlySet<string> = new Set(['.credentials.json', '.claude.json']);

export interface ProjectFileTarget {
  readonly cwd: string;
  readonly path: string;
}

// ¿`path` cae DENTRO de `dir`? `relative` devuelve '' para el propio dir, algo que empieza por '..'
// para lo que queda fuera, y una ruta absoluta cuando estan en unidades distintas (Windows). Es lo que
// distingue "C:\proj\a.md" (dentro) de "C:\proj-otro\a.md" (fuera), que un `startsWith` confunde.
function isInside(dir: string, path: string): boolean {
  const rel = relative(dir, path);
  return rel.length > 0 && !rel.startsWith('..') && !isAbsolute(rel);
}

// La ruta absoluta de un fichero del panel, relativa al cwd de la conversacion. Exportada porque el
// dialogo de aprobacion (main) tiene que ensenar y guardar EXACTAMENTE la misma ruta que luego se lee.
export function resolveProjectFilePath(target: ProjectFileTarget): string {
  return resolve(resolve(target.cwd), target.path);
}

export class ProjectFileService {
  constructor(private readonly deps: ProjectFileDeps) {}

  read(target: ProjectFileTarget): ProjectFileContent {
    const { path, allowed } = this.classify(target);
    // Fuera de las raices y sin aprobar: no es un error, es una PREGUNTA pendiente. El panel la ve por
    // `outsideCwd` y ofrece abrirlo (dialogo en main); el contenido no sale hasta entonces.
    if (!allowed) return { path, content: null, mtimeMs: null, tooLarge: false, outsideCwd: true };
    if (!this.deps.isRegularFile(path)) {
      // No es un caso raro: el agente pudo crear el fichero y borrarlo despues, o la conversacion se
      // reabrio en otra maquina. Se dice claro en vez de devolver un contenido vacio que se veria como
      // un fichero de verdad.
      return { path, content: null, mtimeMs: null, tooLarge: false };
    }
    // Antes que el tamaño: un binario grande se dice «binario» (ábrelo fuera), no «demasiado grande».
    if (this.deps.isBinary(path)) return { path, content: null, mtimeMs: this.deps.mtimeMs(path), tooLarge: false, binary: true };
    const bytes = this.deps.byteLength(path);
    if (bytes > MAX_PROJECT_FILE_BYTES) {
      return { path, content: null, mtimeMs: this.deps.mtimeMs(path), tooLarge: true };
    }
    return { path, content: this.deps.readFile(path), mtimeMs: this.deps.mtimeMs(path), tooLarge: false };
  }

  // URL para pintar una imagen o un PDF (nunca como texto). Mismas fronteras que `read`; además solo los tipos de
  // `mediaMimeOf` y nunca los ficheros de credenciales, aunque estén dentro de la carpeta.
  media(target: ProjectFileTarget): ProjectFileMedia {
    const { realPath, allowed } = this.classify(target);
    this.assertServableMedia(realPath);
    if (!allowed) return { kind: 'outside' };
    if (!this.deps.isRegularFile(realPath)) return { kind: 'missing' };
    const mtimeMs = this.deps.mtimeMs(realPath);
    if (mtimeMs === null) return { kind: 'missing' };
    const bytes = this.deps.byteLength(realPath);
    if (bytes > MAX_MEDIA_BYTES) return { kind: 'tooLarge', bytes };
    const url = this.deps.issueMediaUrl(realPath, mtimeMs);
    const pages = mediaMimeOf(realPath) === PDF_MIME ? this.deps.countPages(realPath) : null;
    return pages === null ? { kind: 'ok', url, bytes, mtimeMs } : { kind: 'ok', url, bytes, mtimeMs, pages };
  }

  // Una hoja de un libro .xlsx/.xlsm para la tabla de solo lectura. Mismas fronteras que `read`: fuera de las raíces y sin
  // aprobar no es un error sino una PREGUNTA pendiente (`outside`, como el texto y los medios); además solo libros, un
  // índice entero >= 0 y un tope de tamaño que se dice (`UserFacingError`), no se trunca. Lo que no se puede mostrar
  // lanza con el valor recibido.
  sheet(target: ProjectFileTarget & { readonly sheetIndex: number }): ProjectFileSheet {
    assertSheetIndex(target.sheetIndex);
    const { realPath, allowed } = this.classify(target);
    if (!isWorkbookName(realPath)) throw new Error(`Solo se leen como hoja los libros .xlsx y .xlsm, no: ${realPath}`);
    if (!allowed) return { kind: 'outside' };
    if (!this.deps.isRegularFile(realPath)) throw new Error(`No existe el libro: ${realPath}`);
    const bytes = this.deps.byteLength(realPath);
    if (bytes > MAX_XLSX_BYTES) {
      throw new UserFacingError(localized('errors.files.xlsxTooLarge', { bytes: String(bytes), max: String(MAX_XLSX_BYTES) }));
    }
    return { kind: 'ok', view: readXlsx(this.deps.readBytes(realPath), target.sheetIndex) };
  }

  // La ruta real de un fichero que Ficheros ya puede leer, para abrirlo fuera de Mage. Lo que no puede leer no se abre.
  openablePath(target: ProjectFileTarget): string {
    const { realPath, allowed } = this.classify(target);
    if (!allowed) throw new Error(`No se puede abrir fuera un fichero que Ficheros no puede leer: ${realPath}`);
    return realPath;
  }

  private assertServableMedia(realPath: string): void {
    if (NEVER_SERVED_FILE_NAMES.has(basename(realPath).toLowerCase())) {
      throw new Error(`Los ficheros de credenciales no se sirven como medio: ${realPath}`);
    }
    if (mediaMimeOf(realPath) === null) throw new Error(`Solo se sirven imágenes y PDF como medio, no: ${realPath}`);
  }

  // `expectedMtimeMs` es el mtime que el panel leyo (null = "no existia cuando lo lei"). Devuelve el
  // nuevo mtime para que el panel siga teniendo un testigo valido tras guardar.
  write(target: ProjectFileTarget & { readonly content: string; readonly expectedMtimeMs: number | null }): ProjectFileContent {
    const { path, allowed } = this.classify(target);
    if (!allowed) {
      throw new UserFacingError(localized('errors.files.writeNotApproved', { path: target.path }));
    }
    const current = this.deps.mtimeMs(path);
    if (current !== target.expectedMtimeMs) {
      throw new UserFacingError(
        localized('errors.files.changedOnDisk', { expected: String(target.expectedMtimeMs), actual: String(current) }),
      );
    }
    this.deps.writeFile(path, target.content);
    return { path, content: target.content, mtimeMs: this.deps.mtimeMs(path), tooLarge: false };
  }

  // Precondicion compartida por las dos operaciones: ruta dentro del cwd de la conversacion, en una de
  // las raices permitidas de fuera (planes, memoria y scratchpad del CLI), aprobada por el usuario o
  // tocada por una conversacion (salvo las credenciales).
  private classify(target: ProjectFileTarget): { readonly path: string; readonly realPath: string; readonly allowed: boolean } {
    if (target.cwd.trim().length === 0) throw new Error('Carpeta de la conversación vacía al abrir un fichero');
    if (target.path.trim().length === 0) throw new Error('Ruta de fichero vacía');
    const path = resolveProjectFilePath(target);
    const realPath = resolvedPath(path);
    const allowed = isInside(resolvedPath(target.cwd), realPath) || this.deps.isAllowedOutsideCwd(realPath) || this.deps.isApprovedOutside(realPath) || this.isTouched(realPath);
    return { path, realPath, allowed };
  }

  private isTouched(realPath: string): boolean {
    return !NEVER_SERVED_FILE_NAMES.has(basename(realPath).toLowerCase()) && this.deps.isTouchedByConversation(realPath);
  }
}

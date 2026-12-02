import { extname } from 'node:path';

// Extensiones que el sistema EJECUTA (o interpreta como programa) al abrirlas con su aplicación asociada. Un fichero que
// escribió un agente con una de ellas se muestra en su carpeta, nunca se abre: abrirlo lo lanzaría.
const LAUNCHABLE_EXTENSIONS: ReadonlySet<string> = new Set([
  // Windows
  'exe', 'bat', 'cmd', 'com', 'ps1', 'psm1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'msi', 'msp', 'lnk', 'scr', 'cpl',
  'hta', 'reg', 'pif', 'msc',
  // Unix, macOS y Linux
  'sh', 'bash', 'zsh', 'command', 'app', 'desktop', 'appimage', 'run', 'scpt', 'workflow',
  // Java
  'jar', 'jnlp',
]);

// Windows ignora los puntos y los espacios del final: «a.bat.» y «a.bat » se ejecutan como «a.bat». Se quitan antes de
// mirar la extensión para que no sirvan de rodeo.
function withoutTrailingDotsAndSpaces(path: string): string {
  return path.replace(/[. ]+$/, '');
}

export function opensAsProgram(path: string): boolean {
  const extension = extname(withoutTrailingDotsAndSpaces(path)).slice(1).toLowerCase();
  return LAUNCHABLE_EXTENSIONS.has(extension);
}

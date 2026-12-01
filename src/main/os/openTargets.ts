// Comando por SO para abrir un navegador en ventana privada. PURO y testeable: devuelve {command, args}.
export interface OpenCommand {
  readonly command: string;
  readonly args: readonly string[];
}

// --- Ventana privada del navegador (Fase 9.2) --------------------------------------------------

// Un navegador candidato para abrir el login en ventana PRIVADA. `flag` es su bandera de sesion
// limpia; `path` la ruta/comando con el que se lanza.
//
// Por que hace falta: el alta de cuenta abre la pagina de login de Anthropic. En un navegador con la
// sesion de otra cuenta ya iniciada, autoriza ESA — y la cuenta nueva acaba siendo la vieja sin que
// nadie se entere. La ventana privada es lo unico que garantiza un login limpio.
export interface PrivateBrowserCandidate {
  readonly path: string; // ruta absoluta (Windows/macOS) o comando del PATH (Linux)
  readonly flag: string;
  readonly label: string;
}

// LIMITE CONOCIDO, y no tiene arreglo por flags: Chrome y Edge reutilizan UN UNICO perfil de
// incognito entre ventanas, y Firefox una sola sesion privada. Si queda abierta la ventana privada de
// la cuenta #2 y se anade la #3, se aterriza en la sesion de la #2. Se avisa desde la UI.
//
// Safari queda fuera a proposito: no tiene bandera de linea de comandos para abrir en privado.
export function privateBrowserCandidates(
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): readonly PrivateBrowserCandidate[] {
  if (platform === 'win32') return windowsCandidates(env);
  if (platform === 'darwin') {
    return [
      { path: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', flag: '--incognito', label: 'Chrome' },
      { path: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', flag: '--inprivate', label: 'Edge' },
      { path: '/Applications/Firefox.app/Contents/MacOS/firefox', flag: '-private-window', label: 'Firefox' },
      { path: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', flag: '--incognito', label: 'Brave' },
    ];
  }
  // Linux y demas POSIX: los navegadores SI estan en el PATH con nombre estable.
  return [
    { path: 'google-chrome', flag: '--incognito', label: 'Chrome' },
    { path: 'chromium', flag: '--incognito', label: 'Chromium' },
    { path: 'chromium-browser', flag: '--incognito', label: 'Chromium' },
    { path: 'firefox', flag: '-private-window', label: 'Firefox' },
    { path: 'brave-browser', flag: '--incognito', label: 'Brave' },
    { path: 'microsoft-edge', flag: '--inprivate', label: 'Edge' },
  ];
}

// En Windows los navegadores NO estan en el PATH (medido el 2026-09-14: `where chrome|msedge|firefox`
// no encuentra ninguno en una maquina con Chrome y Edge instalados). Se buscan en sus rutas de
// instalacion, que salen de las variables del SO — nunca de un "C:\Program Files" escrito a mano, que
// se rompe en cuanto Windows no esta en C: o en ingles.
function windowsCandidates(env: Readonly<Record<string, string | undefined>>): readonly PrivateBrowserCandidate[] {
  const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(
    (root): root is string => typeof root === 'string' && root.length > 0,
  );
  const relatives: readonly { readonly tail: string; readonly flag: string; readonly label: string }[] = [
    { tail: 'Google\\Chrome\\Application\\chrome.exe', flag: '--incognito', label: 'Chrome' },
    { tail: 'Microsoft\\Edge\\Application\\msedge.exe', flag: '--inprivate', label: 'Edge' },
    { tail: 'Mozilla Firefox\\firefox.exe', flag: '-private-window', label: 'Firefox' },
    { tail: 'BraveSoftware\\Brave-Browser\\Application\\brave.exe', flag: '--incognito', label: 'Brave' },
  ];
  return roots.flatMap((root) =>
    relatives.map((entry) => ({ path: `${root}\\${entry.tail}`, flag: entry.flag, label: entry.label })),
  );
}

// Comando para abrir `url` en ventana privada con un candidato concreto. La URL va como argumento
// SUELTO (nunca concatenada en una cadena de shell): se lanza sin shell, asi que sus `&` no reparsean.
export function buildPrivateBrowserCommand(candidate: PrivateBrowserCandidate, url: string): OpenCommand {
  if (url.trim().length === 0) throw new Error(`URL vacia para abrir en privado: ${JSON.stringify(url)}`);
  return { command: candidate.path, args: [candidate.flag, url] };
}

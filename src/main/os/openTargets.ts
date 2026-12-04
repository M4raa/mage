// Comando por SO para abrir un navegador en ventana privada. PURO y testeable: devuelve {command, args}.
export interface OpenCommand {
  readonly command: string;
  readonly args: readonly string[];
}

// Navegador candidato para abrir el login en ventana privada: `flag` es su bandera de sesion limpia y
// `path` la ruta o comando con el que se lanza. Sin ventana privada, una sesion de otra cuenta ya
// iniciada autorizaria esa y la cuenta nueva acabaria siendo la vieja.
export interface PrivateBrowserCandidate {
  readonly path: string; // ruta absoluta (Windows/macOS) o comando del PATH (Linux)
  readonly flag: string;
  readonly label: string;
}

// Limite conocido, sin arreglo por flags: Chrome y Edge reutilizan un unico perfil de incognito entre
// ventanas y Firefox una sola sesion privada; si sigue abierta la ventana de otra cuenta, se aterriza en su
// sesion (la UI avisa). Safari queda fuera: no tiene bandera para abrir en privado.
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
  // Linux y demas POSIX: los navegadores si estan en el PATH con nombre estable.
  return [
    { path: 'google-chrome', flag: '--incognito', label: 'Chrome' },
    { path: 'chromium', flag: '--incognito', label: 'Chromium' },
    { path: 'chromium-browser', flag: '--incognito', label: 'Chromium' },
    { path: 'firefox', flag: '-private-window', label: 'Firefox' },
    { path: 'brave-browser', flag: '--incognito', label: 'Brave' },
    { path: 'microsoft-edge', flag: '--inprivate', label: 'Edge' },
  ];
}

// En Windows los navegadores no estan en el PATH (medido: `where chrome|msedge|firefox` no los encuentra).
// Se buscan en sus rutas de instalacion, tomadas de las variables del SO y nunca de un `C:\Program Files` fijo.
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

// Comando para abrir `url` en ventana privada con un candidato. La URL va como argumento suelto y sin shell.
export function buildPrivateBrowserCommand(candidate: PrivateBrowserCandidate, url: string): OpenCommand {
  if (url.trim().length === 0) throw new Error(`URL vacia para abrir en privado: ${JSON.stringify(url)}`);
  return { command: candidate.path, args: [candidate.flag, url] };
}

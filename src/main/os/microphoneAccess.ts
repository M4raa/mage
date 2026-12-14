// Acceso al micrófono del SO antes de abrirlo. macOS lo pide a nivel de aplicación (TCC). Windows tiene un ajuste global
// para las aplicaciones de escritorio que Electron lee pero no puede pedir: solo se comprueba. Linux no tiene nada que
// mirar aquí: si falla, `getUserMedia` lo cuenta quien captura.

// Lo mínimo que se usa de `systemPreferences` (`askForMediaAccess` solo existe en macOS).
export interface MicrophonePreferences {
  getMediaAccessStatus(mediaType: 'microphone'): string;
  askForMediaAccess(mediaType: 'microphone'): Promise<boolean>;
}

export interface MicrophoneAccessDeps {
  readonly platform: NodeJS.Platform;
  readonly systemPreferences: MicrophonePreferences;
}

// ¿Puede Mage usar el micrófono? En macOS mira el estado y, si no está concedido, lo pide (si el usuario ya lo denegó,
// macOS no vuelve a preguntar y `askForMediaAccess` contesta false al momento). En Windows, false solo si el sistema lo
// tiene denegado: un estado dudoso (`unknown`, `not-determined`) no bloquea y lo resuelve `getUserMedia`. En Linux, true.
export async function ensureMicrophoneAccess(deps: MicrophoneAccessDeps): Promise<boolean> {
  if (deps.platform === 'win32') return deps.systemPreferences.getMediaAccessStatus('microphone') !== 'denied';
  if (deps.platform !== 'darwin') return true;
  if (deps.systemPreferences.getMediaAccessStatus('microphone') === 'granted') return true;
  return deps.systemPreferences.askForMediaAccess('microphone');
}

// Acceso al micrófono del SO. Solo macOS lo pide a nivel de aplicación (TCC); Windows y Linux no tienen nada que
// preguntar aquí: si el usuario lo tiene apagado, `getUserMedia` falla y lo cuenta quien captura.

// Lo mínimo que se usa de `systemPreferences` (los dos solo existen en macOS).
export interface MicrophonePreferences {
  getMediaAccessStatus(mediaType: 'microphone'): string;
  askForMediaAccess(mediaType: 'microphone'): Promise<boolean>;
}

export interface MicrophoneAccessDeps {
  readonly platform: NodeJS.Platform;
  readonly systemPreferences: MicrophonePreferences;
}

// ¿Puede Mage usar el micrófono? En macOS mira el estado y, si no está concedido, lo pide (si el usuario ya lo denegó,
// macOS no vuelve a preguntar y `askForMediaAccess` contesta false al momento). En el resto de sistemas, true.
export async function ensureMicrophoneAccess(deps: MicrophoneAccessDeps): Promise<boolean> {
  if (deps.platform !== 'darwin') return true;
  if (deps.systemPreferences.getMediaAccessStatus('microphone') === 'granted') return true;
  return deps.systemPreferences.askForMediaAccess('microphone');
}

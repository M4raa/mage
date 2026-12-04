// Detección de plataforma para resolver `CmdOrCtrl`. `navigator.platform` está obsoleto en el estándar web pero sigue
// disponible en el renderer de Electron (Chromium) y basta: solo hace falta distinguir «es mac o no», y nunca se
// guarda ni se muestra literal.
export function isMacPlatform(): boolean {
  return navigator.platform.toLowerCase().includes('mac');
}

// Windows: sus rutas no distinguen mayúsculas (agrupar carpetas del historial).
export function isWindowsPlatform(): boolean {
  // Guardado: los tests del store corren en Node, donde `navigator.platform` puede no existir.
  return globalThis.navigator?.platform?.toLowerCase().startsWith('win') ?? false;
}

import type { ThemePreference } from '@shared/settings';

// Colores de la miniatura de cada tema base de Apariencia. Son fijos a propósito: una miniatura del tema claro tiene que
// verse clara aunque Mage esté ahora en oscuro, así que no pueden salir de los tokens (que siguen al tema activo).
// Reproducen los valores de `window`, `rail` y `border-pop` de cada tema en `index.css`: si cambian allí, cambian aquí.
export interface Swatch {
  readonly window: string;
  readonly side: string;
  readonly line: string;
}

const LIGHT: Swatch = { window: '#f5f1e9', side: '#eee8dd', line: '#d3c9b9' };
const DARK: Swatch = { window: '#161412', side: '#1a1815', line: '#3b352e' };
// «Sistema» enseña las dos mitades: la clara a la izquierda y la oscura a la derecha; lo demás, en gris neutro.
const SYSTEM: Swatch = {
  window: `linear-gradient(90deg, ${LIGHT.window} 50%, ${DARK.window} 50%)`,
  side: 'rgba(127, 127, 127, .35)',
  line: 'rgba(127, 127, 127, .6)',
};

export const BASE_THEME_SWATCH: Readonly<Record<ThemePreference, Swatch>> = { system: SYSTEM, light: LIGHT, dark: DARK };

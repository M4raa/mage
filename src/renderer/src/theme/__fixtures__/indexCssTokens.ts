/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Lectura de los tokens de los temas de serie directamente de `index.css`, para los tests de contraste y de paleta.
const LIGHT_SELECTOR = ":root:where([data-theme='light']) {";
const css = readFileSync(fileURLToPath(new URL('../../index.css', import.meta.url)), 'utf8');

export type SeriesTheme = 'dark' | 'light';

// Bloque de variables de un tema de serie de index.css: el oscuro es el `@theme {` y el claro el `:where` de abajo.
export function themeBlock(theme: SeriesTheme): string {
  const lightStart = css.indexOf(LIGHT_SELECTOR);
  if (lightStart < 0) throw new Error('index.css sin bloque del tema claro');
  if (theme === 'dark') return css.slice(css.indexOf('@theme {'), lightStart);
  return css.slice(lightStart, css.indexOf('\n}\n', lightStart));
}

// Valor hexadecimal de un token en un bloque; lanza si el token no está o no es un hex.
export function token(block: string, name: string): string {
  const value = tokenOrNull(block, name);
  if (value === null) throw new Error(`index.css sin ${name} en el bloque`);
  return value;
}

// Igual que `token`, pero devuelve null si falta: para comparar una tabla entera con una aserción.
export function tokenOrNull(block: string, name: string): string | null {
  const match = new RegExp(`${name}:\\s*(#[0-9a-fA-F]{3,8})\\s*;`).exec(block);
  return match?.[1] ?? null;
}

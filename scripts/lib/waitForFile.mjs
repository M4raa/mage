import fs from 'node:fs';

export function readIfExists(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : null;
}

// Lo justo del ultimo texto para ver por que no se cumplio, sin volcar un fichero entero en el informe.
const MAX_TEXT_IN_ERROR = 2000;

function describeTimeout(file, timeoutMs, text) {
  if (text === null) return `${file} no existe tras ${timeoutMs} ms`;
  const shown = text.length > MAX_TEXT_IN_ERROR ? `${text.slice(0, MAX_TEXT_IN_ERROR)}… (recortado, ${text.length} caracteres)` : text;
  return `${file} no cumplio la condicion en ${timeoutMs} ms; ultimo texto: ${shown}`;
}

// Espera a que un fichero cumpla `predicate` (los ajustes se guardan con debounce, la boveda al momento) y devuelve su
// texto. Si se agota el plazo sin cumplirse, lanza con el ultimo texto leido: nunca da por buena una espera que no se
// cumplio. `read` se inyecta en los tests.
export async function waitForFile(file, predicate, { timeoutMs, pollIntervalMs, read = readIfExists }) {
  if (!(timeoutMs > 0) || !(pollIntervalMs > 0)) throw new Error(`waitForFile: plazos no validos (timeoutMs=${timeoutMs}, pollIntervalMs=${pollIntervalMs})`);
  const deadline = Date.now() + timeoutMs;
  let text = read(file);
  while (text === null || !predicate(text)) {
    if (Date.now() >= deadline) throw new Error(describeTimeout(file, timeoutMs, text));
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    text = read(file);
  }
  return text;
}

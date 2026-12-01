// Frontmatter «YAML-lite» de los .md del CLI (recuerdos, SKILL.md). Puro y compartido: lo usan el renderer (memoria,
// detalle de una skill, tareas programadas) y main (la lista de skills del disco).

export interface Frontmatter {
  readonly attributes: Readonly<Record<string, string>>;
  readonly body: string;
}

const DELIMITER = '---';

// Separa el frontmatter (bloque entre `---` al inicio) del cuerpo. Aplana un nivel de anidamiento
// (p.ej. `metadata:` seguido de `  type: project` guarda `type`) usando la clave hoja tras el trim.
// Sin frontmatter válido -> atributos vacíos y todo el contenido como cuerpo (nunca lanza).
// ponytail: los valores multilínea de YAML (`description: >`) no se pliegan; con un parser YAML si hicieran falta.
export function parseFrontmatter(content: string): Frontmatter {
  const lines = content.split(/\r?\n/);
  if ((lines[0] ?? '').trim() !== DELIMITER) return { attributes: {}, body: content };

  const closingIndex = lines.findIndex((line, i) => i > 0 && line.trim() === DELIMITER);
  if (closingIndex === -1) return { attributes: {}, body: content }; // sin cierre: no es frontmatter

  const attributes: Record<string, string> = {};
  for (let i = 1; i < closingIndex; i++) {
    const line = lines[i] ?? '';
    const separator = line.indexOf(':');
    if (separator === -1) continue;
    const key = line.slice(0, separator).trim();
    const value = stripQuotes(line.slice(separator + 1).trim());
    // Valor vacío = clave contenedora (p.ej. `metadata:`); sus hijos indentados se aplanan solos.
    if (key.length === 0 || value.length === 0) continue;
    if (attributes[key] === undefined) attributes[key] = value; // primera aparición gana
  }
  const body = lines.slice(closingIndex + 1).join('\n').replace(/^\n+/, '');
  return { attributes, body };
}

function stripQuotes(value: string): string {
  const first = value.charAt(0);
  const last = value.charAt(value.length - 1);
  if (value.length >= 2 && (first === '"' || first === "'") && last === first) return value.slice(1, -1);
  return value;
}

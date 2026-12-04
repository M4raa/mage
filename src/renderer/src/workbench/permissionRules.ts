// Reglas «Permitir siempre <tool> aquí» de UNA conversación. PURO: datos → datos.
//
// Alcance, por ser una decisión de seguridad: la regla es POR CONVERSACIÓN y POR NOMBRE DE TOOL. Lo primero, porque
// «aquí» es esta conversación: una regla que se filtrara a otras de la misma carpeta sería una sorpresa
// desagradable. Lo segundo es el techo conocido: `Permitir siempre Bash aquí` autoriza CUALQUIER comando en esta
// conversación, no solo el que estaba en pantalla; es lo que promete el botón, se ve listado en el panel de Permisos
// y se revoca desde ahí. Una mejora posible es un patrón por tool (`Bash(git log:*)`, como hace el propio CLI).
//
// Nunca se crea una regla sola: solo la crea el usuario pulsando el botón de la tarjeta.

// ¿Esta tool tiene permiso permanente en esta conversación?
export function isAlwaysAllowed(rules: readonly string[], toolName: string): boolean {
  const wanted = toolName.trim();
  if (wanted.length === 0) return false;
  return rules.includes(wanted);
}

// Revoca la regla. Devuelve el MISMO array si no estaba (mismo contrato que `cancelQuestionBlock` en
// engineBlocks): el caller puede distinguir "no habia nada que cambiar" sin comparar contenidos.
export function removeAlwaysAllow(rules: readonly string[], toolName: string): readonly string[] {
  if (!rules.includes(toolName)) return rules;
  return rules.filter((rule) => rule !== toolName);
}

// Lo que se persiste en el indice: lista saneada (sin vacios, sin duplicados, orden conservado). Se
// aplica al LEER del indice, que es un fichero que puede haberse editado a mano o venir de una version
// anterior de Mage — la frontera valida, no confia.
export function sanitizeAlwaysAllow(values: readonly string[] | undefined): readonly string[] {
  if (values === undefined) return [];
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    clean.push(trimmed);
  }
  return clean;
}

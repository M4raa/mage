// Marcadores que guardaron versiones anteriores en workspaces e índices: se leen como «sin título». El marcador
// actual es el título vacío, que se pinta con `tabs.untitled` en el idioma activo.
const LEGACY_UNTITLED_TITLES: ReadonlySet<string> = new Set(['Nuevo chat', 'Nueva conversación']);

// True si el título es el vacío o un marcador heredado: el primer prompt puede reemplazarlo.
export function isPlaceholderTitle(title: string): boolean {
  return title.trim().length === 0 || LEGACY_UNTITLED_TITLES.has(title);
}

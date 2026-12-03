import type { ImportedTheme } from '@shared/settings';
import type { FetchedVscodeTheme, FetchThemeParams, ThemeSearchItem } from '@shared/themeMarket';
import { mapVscodeTheme } from '../../vscodeTheme';

const OVSX_PREFIX = 'ovsx:';
// Open VSX resuelve `latest` a la última versión publicada; el tema guardado no recuerda la suya.
const LATEST_VERSION = 'latest';
// Token que solo traen los temas importados desde F5.2: su ausencia delata un tema anterior.
const SELECTION_INK_TOKEN = '--color-mg-sel-ink';

const VARIANT_SEPARATOR = '#';

export interface OvsxThemeRef {
  readonly namespace: string;
  readonly name: string;
  // Ruta del fichero de la variante dentro del .vsix; ausente = la primera contribución de la extensión.
  readonly path?: string;
}

// Id de una variante de la extensión. La primera conserva `ovsx:<namespace>.<name>` (los temas ya importados siguen
// valiendo); las demás añaden `#<path>`.
export function variantThemeId(namespace: string, name: string, path: string, firstPath: string): string {
  const base = `${OVSX_PREFIX}${namespace}.${name}`;
  return path === firstPath ? base : `${base}${VARIANT_SEPARATOR}${path}`;
}

// Separa `ovsx:<namespace>.<name>[#<path>]` en sus partes (el namespace de Open VSX no lleva puntos). Otro prefijo, sin
// punto, o con alguna parte vacía (también la ruta tras `#`) -> null.
export function parseOvsxThemeId(id: string): OvsxThemeRef | null {
  if (!id.startsWith(OVSX_PREFIX)) return null;
  const rest = id.slice(OVSX_PREFIX.length);
  const hash = rest.indexOf(VARIANT_SEPARATOR);
  const head = hash < 0 ? rest : rest.slice(0, hash);
  const path = hash < 0 ? undefined : rest.slice(hash + 1);
  const dot = head.indexOf('.');
  if (dot <= 0 || dot === head.length - 1 || path === '') return null;
  const ref = { namespace: head.slice(0, dot), name: head.slice(dot + 1) };
  return path === undefined ? ref : { ...ref, path };
}

const LABEL_SEPARATOR = ' · ';

// Una entrada importable por cada variante de la extensión. Con varias, la etiqueta lleva el nombre de la variante.
export function buildVariantThemes(
  item: Pick<ThemeSearchItem, 'namespace' | 'name' | 'displayName'>,
  fetched: readonly FetchedVscodeTheme[],
): readonly ImportedTheme[] {
  const firstPath = fetched[0]?.path ?? '';
  return fetched.map((variant) => {
    const mapped = mapVscodeTheme(variant);
    const base = item.displayName.length > 0 ? item.displayName : variant.label;
    return {
      id: variantThemeId(item.namespace, item.name, variant.path, firstPath),
      label: fetched.length > 1 ? `${base}${LABEL_SEPARATOR}${variant.label}` : base,
      type: mapped.type,
      tokens: mapped.tokens,
      tokenColors: variant.tokenColors,
    };
  });
}

// Nombre de la variante tal y como lo muestra el chip: la etiqueta sin el prefijo `<displayName> · ` que le puso
// `buildVariantThemes` (sin ese prefijo, la etiqueta entera).
export function variantName(label: string, displayName: string): string {
  const prefix = `${displayName}${LABEL_SEPARATOR}`;
  return displayName.length > 0 && label.startsWith(prefix) ? label.slice(prefix.length) : label;
}

// ¿Se importó antes de F5.2 (sin los respaldos de contraste) y se puede volver a importar desde Open VSX?
export function canReimportTheme(theme: ImportedTheme): boolean {
  return theme.tokens[SELECTION_INK_TOKEN] === undefined && parseOvsxThemeId(theme.id) !== null;
}

// Vuelve a leer el tema de Open VSX y devuelve la entrada nueva con el MISMO id y etiqueta. Lanza si el id no es de
// Open VSX o si su variante ya no existe en la extensión; el fallo de red lo propaga quien llama.
export async function reimportTheme(
  theme: ImportedTheme,
  fetchThemes: (params: FetchThemeParams) => Promise<readonly FetchedVscodeTheme[]>,
): Promise<ImportedTheme> {
  const parsed = parseOvsxThemeId(theme.id);
  if (parsed === null) throw new Error(`El tema no viene de Open VSX, no se puede volver a importar: ${JSON.stringify(theme.id)}`);
  const variants = await fetchThemes({ namespace: parsed.namespace, name: parsed.name, version: LATEST_VERSION });
  const fetched = parsed.path === undefined ? variants[0] : variants.find((variant) => variant.path === parsed.path);
  if (fetched === undefined) throw new Error(`La extensión ya no ofrece la variante del tema: ${JSON.stringify(theme.id)}`);
  const mapped = mapVscodeTheme(fetched);
  return { id: theme.id, label: theme.label, type: mapped.type, tokens: mapped.tokens, tokenColors: fetched.tokenColors };
}

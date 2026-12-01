import type { Translate } from '@shared/i18n/translator';
import type { PlainKey } from './SettingsKit';
import { SETTINGS_SECTIONS, type SectionKey } from './settingsSections';

// Búsqueda de ajustes. Lógica pura: el diálogo solo pinta los resultados y salta al elegir uno.
//
// Cada entrada nombra un elemento de la sección que lleva `data-setting-label="<clave>"` en el DOM (un campo, un grupo, un
// botón de alta o una pestaña con nombre fijo). Lo que sale de un dato (el nombre de una cuenta, de un servidor) no se busca.
// Si el elemento aún no está montado al saltar (un grupo que depende de que haya cargado algo), solo se cambia de sección.

export interface SearchEntry {
  readonly section: SectionKey;
  readonly labelKey: PlainKey;
}

// Un resultado: un ajuste concreto, o la sección entera (`labelKey` nulo) cuando lo escrito coincide con su nombre.
export interface SearchHit {
  readonly section: SectionKey;
  readonly labelKey: PlainKey | null;
}

export const MAX_SEARCH_RESULTS = 14;

const entries = (section: SectionKey, labelKeys: readonly PlainKey[]): SearchEntry[] => labelKeys.map((labelKey) => ({ section, labelKey }));

// En el orden de la navegación y, dentro de cada sección, en el que se ven en pantalla.
export const SEARCH_ENTRIES: readonly SearchEntry[] = [
  ...entries('conversations', [
    'settings.conversations.group.start',
    'settings.storage.newFolder.label',
    'settings.storage.retention.label',
    'settings.storage.importedContext.label',
    'settings.conversations.group.working',
    'settings.storage.runningTabClose.label',
    'settings.idleClose.label',
    'settings.keepAlive.label',
    'settings.keepAlive.subscription',
    'settings.keepAlive.apiKey',
    'settings.keepAlive.minContext',
    'settings.keepAlive.maxPause',
    'settings.storage.pullRequests.label',
    'settings.storage.pullRequests.ghNotice',
    'settings.storage.pullRequests.autoArchive',
    'settings.storage.links.toggle',
  ]),
  ...entries('window', [
    'settings.window.group.window',
    'settings.storage.closeBehavior.label',
    'settings.appearance.panelLayoutLabel',
    'settings.window.group.widget',
    'settings.widget.toggle',
    'settings.widget.doNotDisturb',
  ]),
  ...entries('notifications', ['settings.notifications.group.always', 'settings.notifications.group.content']),
  ...entries('keybindings', ['settings.keybindings.onlyChanged']),
  ...entries('appearance', [
    'settings.appearance.group.theme',
    'settings.appearance.baseThemeLabel',
    'settings.language.label',
    'settings.appearance.group.size',
    'settings.appearance.uiScaleLabel',
    'settings.appearance.separatorContrast.label',
    'settings.appearance.opacityLabel',
    'settings.appearance.avatars.label',
    'settings.themeMarket.heading',
  ]),
  ...entries('accounts', ['accounts.add.title']),
  ...entries('providers', ['settings.providers.addProvider', 'settings.providers.shell.label', 'settings.providers.shell.field']),
  ...entries('skills', ['settings.skills.addFromCatalog']),
  ...entries('mcp', [
    'settings.sections.mcpServer.title',
    'settings.mcpServer.delegateLabel',
    'settings.mcpServer.depthLabel',
    'settings.mcpServer.registeredIn',
    'mcp.tabs.servers',
    'mcp.tabs.connectors',
    'mcp.tabs.extensions',
    'mcp.serverDialog.addTitle',
  ]),
  ...entries('plugins', ['settings.plugins.addFromCatalog']),
  ...entries('hooksPermissions', ['settings.permissions.tab.rules', 'settings.permissions.tab.hooks', 'settings.permissions.tab.clients']),
  ...entries('trustedFolders', ['settings.trustedFolders.addLabel']),
  ...entries('organization', ['capabilities.org.thisComputer', 'capabilities.org.restrictions', 'capabilities.org.defaults']),
  ...entries('releaseNotes', ['settings.update.check', 'settings.releaseNotes.versionsAria']),
  ...entries('about', [
    'settings.about.group.thisCopy',
    'settings.about.version',
    'settings.about.engine',
    'settings.about.onboarding',
    'settings.about.thirdPartyTitle',
    'settings.about.packages',
  ]),
];

// Sin mayúsculas ni tildes: «cache» encuentra «caché» y «CACHÉ».
export function normalizeForSearch(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

// Los ajustes que coinciden con lo escrito, con un tope y en el orden de la navegación: la sección primero si su nombre
// coincide, y después sus ajustes. La etiqueta se compara ya traducida, así que sirve en cada idioma.
export function searchSettings(items: readonly SearchEntry[], query: string, t: Translate): SearchHit[] {
  const needle = normalizeForSearch(query);
  if (needle === '') return [];
  const matches = (text: string): boolean => normalizeForSearch(text).includes(needle);
  const hits: SearchHit[] = [];
  for (const section of SETTINGS_SECTIONS) {
    if (matches(t(section.nav)) || matches(t(section.title))) hits.push({ section: section.key, labelKey: null });
    for (const item of items) {
      if (item.section === section.key && matches(t(item.labelKey))) hits.push({ section: item.section, labelKey: item.labelKey });
    }
    if (hits.length >= MAX_SEARCH_RESULTS) break;
  }
  return hits.slice(0, MAX_SEARCH_RESULTS);
}

// Ctrl+F (Cmd+F en macOS), sin más modificadores: dentro de Ajustes enfoca el buscador. Es local al diálogo, no un atajo
// del catálogo.
export function isFindShortcut(e: { readonly key: string; readonly ctrlKey: boolean; readonly metaKey: boolean; readonly altKey: boolean; readonly shiftKey: boolean }): boolean {
  return (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f';
}

// Dónde está el elemento de un ajuste en el DOM. Las claves solo llevan letras, cifras y puntos: no hace falta escaparlas.
export function settingSelector(labelKey: PlainKey): string {
  return `[data-setting-label="${labelKey}"]`;
}

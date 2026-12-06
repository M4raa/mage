import type { MessageKey } from '@shared/i18n/messageKeys.generated';
import type { Translate } from '@shared/i18n/translator';
import type { PlainKey } from './SettingsKit';
import { SETTINGS_SECTIONS, type SectionKey } from './settingsSections';

// Cada entrada nombra un elemento de la sección que lleva `data-setting-label="<clave>"` en el DOM (un campo, un grupo, un
// botón de alta o una pestaña con nombre fijo). Lo que sale de un dato (el nombre de una cuenta, de un servidor) no se busca.
// Si el elemento aún no está montado al saltar (un grupo que depende de que haya cargado algo), solo se cambia de sección.

export interface SearchEntry {
  readonly section: SectionKey;
  readonly labelKey: PlainKey;
  // Los textos que acompañan al ajuste (su descripción y el nombre y la pista de cada opción): se busca también por ellos y
  // el resultado sigue llevando al ajuste. Una clave con parámetros se traduce sin valores.
  readonly detailKeys?: readonly MessageKey[];
  // Valores que no se traducen (los nombres de producto de una opción: «Bash», «PowerShell»).
  readonly detailTexts?: readonly string[];
}

export interface SearchHit {
  readonly section: SectionKey;
  readonly labelKey: PlainKey | null;
}

export const MAX_SEARCH_RESULTS = 14;

type EntryDetails = Pick<SearchEntry, 'detailKeys' | 'detailTexts'>;

// Lo que acompaña a cada ajuste además de su etiqueta, por la clave de esa etiqueta: su descripción, el nombre y la pista
// de cada opción y la unidad del valor. Si un ajuste gana una opción o una descripción, se añade aquí.
const DETAILS: Readonly<Partial<Record<PlainKey, EntryDetails>>> = {
  'settings.storage.newFolder.label': {
    detailKeys: ['settings.storage.newFolder.scratch', 'settings.storage.newFolder.scratchHint', 'settings.storage.newFolder.lastProject', 'settings.storage.newFolder.lastProjectHint'],
  },
  'settings.storage.retention.label': {
    detailKeys: [
      'settings.storage.retention.cliHint',
      'settings.storage.retention.never',
      'settings.storage.retention.neverHint',
      'settings.storage.retention.session',
      'settings.storage.retention.sessionHint',
      'settings.storage.retention.week',
      'settings.storage.retention.weekHint',
      'settings.storage.retention.month',
      'settings.storage.retention.monthHint',
    ],
  },
  'settings.storage.importedContext.label': { detailKeys: ['settings.storage.importedContext.hint', 'settings.storage.importedContext.unit'] },
  'settings.storage.runningTabClose.label': {
    detailKeys: [
      'settings.storage.runningTabClose.ask',
      'settings.storage.runningTabClose.askHint',
      'settings.storage.runningTabClose.background',
      'settings.storage.runningTabClose.backgroundHint',
      'settings.storage.runningTabClose.stop',
      'settings.storage.runningTabClose.stopHint',
    ],
  },
  'settings.idleClose.label': { detailKeys: ['settings.idleClose.hint', 'settings.idleClose.unit'] },
  'settings.keepAlive.subscription': { detailKeys: ['settings.keepAlive.subscriptionHint'] },
  'settings.keepAlive.apiKey': { detailKeys: ['settings.keepAlive.apiKeyHint'] },
  'settings.keepAlive.minContext': { detailKeys: ['settings.keepAlive.minContextHint', 'settings.keepAlive.unitTokens'] },
  'settings.keepAlive.maxPause': { detailKeys: ['settings.keepAlive.maxPauseHint', 'settings.keepAlive.unitHours'] },
  'settings.storage.pullRequests.ghNotice': { detailKeys: ['settings.storage.pullRequests.ghNoticeHint'] },
  'settings.storage.pullRequests.autoArchive': { detailKeys: ['settings.storage.pullRequests.autoArchiveHint'] },
  'settings.storage.links.toggle': { detailKeys: ['settings.storage.links.hint'] },
  'settings.storage.closeBehavior.label': {
    detailKeys: [
      'settings.storage.closeBehavior.ask',
      'settings.storage.closeBehavior.askHint',
      'settings.storage.closeBehavior.background',
      'settings.storage.closeBehavior.backgroundHint',
      'settings.storage.closeBehavior.quit',
      'settings.storage.closeBehavior.quitHint',
    ],
  },
  'settings.appearance.panelLayoutLabel': { detailKeys: ['settings.appearance.panelLayoutHint', 'settings.appearance.panelLayoutReset'] },
  'settings.widget.toggle': { detailKeys: ['settings.widget.descriptionCompanion'] },
  'settings.widget.doNotDisturb': { detailKeys: ['settings.widget.doNotDisturbHint'] },
  'settings.notifications.group.always': {
    detailKeys: ['settings.notifications.always.turnEnd', 'settings.notifications.always.permission', 'settings.notifications.always.error'],
  },
  'settings.notifications.group.content': { detailKeys: ['settings.notifications.contentNote'] },
  'settings.appearance.baseThemeLabel': {
    detailKeys: [
      'settings.appearance.theme.system',
      'settings.appearance.theme.systemHint',
      'settings.appearance.theme.light',
      'settings.appearance.theme.lightHint',
      'settings.appearance.theme.dark',
      'settings.appearance.theme.darkHint',
    ],
  },
  'settings.language.label': {
    detailKeys: ['settings.language.hint', 'settings.language.system', 'settings.language.systemHint', 'settings.language.es', 'settings.language.en'],
  },
  'settings.appearance.uiScaleLabel': { detailKeys: ['settings.appearance.uiScaleHint'] },
  'settings.appearance.separatorContrast.label': {
    detailKeys: ['settings.appearance.separatorContrast.soft', 'settings.appearance.separatorContrast.normal', 'settings.appearance.separatorContrast.strong'],
  },
  'settings.appearance.opacityLabel': { detailKeys: ['settings.appearance.opacityHint'] },
  'settings.appearance.avatars.label': { detailKeys: ['settings.appearance.avatars.top', 'settings.appearance.avatars.rail'] },
  'settings.providers.shell.field': { detailKeys: ['settings.providers.shell.tip', 'settings.providers.shell.auto'], detailTexts: ['Bash', 'PowerShell'] },
  'settings.sections.mcpServer.title': { detailKeys: ['mcp.mage.terminalHelp'] },
  'settings.mcpServer.delegateLabel': { detailKeys: ['settings.mcpServer.enabledHelp'] },
  'settings.mcpServer.depthLabel': { detailKeys: ['settings.mcpServer.depthHelp'] },
  'capabilities.org.thisComputer': { detailKeys: ['capabilities.org.managed.mdmNote'] },
  'settings.about.group.thisCopy': { detailKeys: ['settings.about.license'] },
  'settings.about.onboarding': { detailKeys: ['settings.about.onboardingHint', 'settings.about.reopenOnboarding'] },
  'settings.about.packages': { detailKeys: ['settings.about.thirdPartyText', 'settings.about.chromiumSeparate', 'settings.about.licensesShow'] },
};

const entries = (section: SectionKey, labelKeys: readonly PlainKey[]): SearchEntry[] =>
  labelKeys.map((labelKey) => ({ section, labelKey, ...DETAILS[labelKey] }));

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
  ...entries('hooksPermissions', ['settings.permissions.tab.rules', 'settings.permissions.tab.hooks', 'settings.permissions.tab.clients', 'settings.permissions.codex.title', 'settings.permissions.agy.title']),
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

// Las claves con parámetros se traducen sin valores: el hueco queda vacío y el resto del texto sigue siendo buscable.
const translateBare = (t: Translate, key: MessageKey): string => (t as unknown as (key: MessageKey) => string)(key);

function matchesDetail(item: SearchEntry, matches: (text: string) => boolean, t: Translate): boolean {
  return (item.detailTexts ?? []).some(matches) || (item.detailKeys ?? []).some((key) => matches(translateBare(t, key)));
}

// Los ajustes que coinciden con lo escrito, con un tope y en el orden de la navegación: la sección primero si su nombre
// coincide, y después sus ajustes por etiqueta. Los que solo coinciden por su descripción o sus opciones van detrás de
// todos esos, en el mismo orden. Los textos se comparan ya traducidos, así que sirve en cada idioma.
export function searchSettings(items: readonly SearchEntry[], query: string, t: Translate): SearchHit[] {
  const needle = normalizeForSearch(query);
  if (needle === '') return [];
  const matches = (text: string): boolean => normalizeForSearch(text).includes(needle);
  const hits: SearchHit[] = [];
  const labelMatched = new Set<SearchEntry>();
  for (const section of SETTINGS_SECTIONS) {
    if (matches(t(section.nav)) || matches(t(section.title))) hits.push({ section: section.key, labelKey: null });
    for (const item of items) {
      if (item.section !== section.key || !matches(t(item.labelKey))) continue;
      labelMatched.add(item);
      hits.push({ section: item.section, labelKey: item.labelKey });
    }
    if (hits.length >= MAX_SEARCH_RESULTS) return hits.slice(0, MAX_SEARCH_RESULTS);
  }
  for (const section of SETTINGS_SECTIONS) {
    for (const item of items) {
      if (item.section !== section.key || labelMatched.has(item) || !matchesDetail(item, matches, t)) continue;
      hits.push({ section: item.section, labelKey: item.labelKey });
    }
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

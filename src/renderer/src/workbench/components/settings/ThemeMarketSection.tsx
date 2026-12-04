import { useEffect, useRef, useState } from 'react';
import type { ImportedTheme } from '@shared/settings';
import type { ThemeSearchItem } from '@shared/themeMarket';
import { isNotAColorThemeError } from '@shared/themeMarket';
import { hasReliableThumbnail, pickPreviewSyntaxColors } from '../../vscodeTheme';
import {
  applyBackgroundOpacity,
  applyCustomThemeTokens,
  applyResolvedTheme,
  applyThemeFromSettings,
  syncTitleBarOverlay,
  systemPrefersDark,
} from '../../theme';
import { useWorkbenchStore } from '../../workbenchStore';
import { reportActionError } from '../../notificationStore';
import { buildVariantThemes, canReimportTheme, reimportTheme, variantName } from './themeReimport';
import { Icon } from '../Icon';
import { BUTTON_CLASS, GHOST_BUTTON_CLASS, InlineConfirm, Note, PRIMARY_BUTTON_CLASS, TextField } from './SettingsKit';
import { useT } from '../../../i18n/uiLanguage';
import { formatInteger } from '../../../i18n/format';
import { describeError } from '../../describeError';

// Miniaturas bajo demanda, caché de módulo y previsualización sin persistir: ver docs/arquitectura/interfaz-paneles.md#invariantes-y-trampas

// Por debajo del mínimo de caracteres no se deja la lista vacía: se piden los temas más descargados.
const THEME_SEARCH_DEBOUNCE_MS = 350;
const THEME_SEARCH_MIN_CHARS = 2;
// La búsqueda trae una página grande (SEARCH_PAGE_SIZE en themeMarketService): se revela por trozos
// para no pintar una rejilla de 100 tarjetas.
const INITIAL_VISIBLE_CARDS = 12;
const VISIBLE_CARDS_STEP = 12;
// El margen adelanta la descarga medio scroll: la miniatura suele estar lista cuando la tarjeta entra.
const OBSERVER_ROOT_MARGIN = '300px';
// Cuatro descargas a la vez bastan sin maltratar a Open VSX, un registro comunitario y gratuito.
const THUMBNAIL_CONCURRENCY = 4;

// Id estable de una extensión (namespace.name); coincide con el de su primera variante (`variantThemeId`).
function ovsxId(item: ThemeSearchItem): string {
  return `ovsx:${item.namespace}.${item.name}`;
}

// Cachés de módulo, fuera de React a propósito: Ajustes se monta y desmonta en cada apertura. Se pierden
// al recargar la ventana.
// Una extensión puede traer varios temas: se guarda la lista de variantes, en el orden del manifest.
const thumbnailCache = new Map<string, readonly ImportedTheme[]>();
const failedCache = new Set<string>();
const notAThemeCache = new Set<string>();
const inFlight = new Set<string>();
// Resultados por query normalizada (la vacía son «los más descargados»).
const searchCache = new Map<string, readonly ThemeSearchItem[]>();

export function ThemeMarketSection({
  activeThemeId,
  importedThemes,
  backgroundOpacity,
  onApplyImported,
  onSelect,
  onRemove,
}: {
  readonly activeThemeId: string | null;
  readonly importedThemes: readonly ImportedTheme[];
  readonly backgroundOpacity: number;
  readonly onApplyImported: (imported: ImportedTheme) => void;
  readonly onSelect: (id: string | null) => void;
  readonly onRemove: (id: string) => void;
}): React.JSX.Element {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<readonly ThemeSearchItem[]>(() => searchCache.get('') ?? []);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_CARDS);
  const thumbnails = useThemeThumbnails();
  const preview = useThemePreview(backgroundOpacity);
  const replaceImported = useWorkbenchStore((s) => s.replaceImportedTheme);
  const t = useT();
  const reimport = (theme: ImportedTheme): void => {
    reimportTheme(theme, window.mage.fetchThemes)
      .then(replaceImported)
      .catch((err: unknown) => reportActionError(t('settings.appearance.reimportFailed'), err, 'theme'));
  };

  // Con debounce; se descarta el resultado si el query cambia (guard `active`). Con menos de
  // THEME_SEARCH_MIN_CHARS se busca en vacío y el servicio devuelve los más descargados.
  useEffect(() => {
    const clean = query.trim();
    const effective = clean.length < THEME_SEARCH_MIN_CHARS ? '' : clean;
    setVisibleCount(INITIAL_VISIBLE_CARDS);
    const cached = searchCache.get(effective);
    if (cached !== undefined) {
      setResults(cached);
      setLoading(false);
      setError(null);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    const timer = setTimeout(() => {
      window.mage
        .searchThemes(effective)
        .then((items) => {
          searchCache.set(effective, items);
          if (active) setResults(items);
        })
        .catch((err: unknown) => {
          if (active) setError(err instanceof Error ? describeError(err) : String(err));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, THEME_SEARCH_DEBOUNCE_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query]);

  // Open VSX mete los icon themes en `category=Themes` y no tienen `contributes.themes`: no se pueden
  // aplicar (medido el 2026-09-17: 4 de los 24 primeros resultados). Se caen de la lista al saberlo.
  const listed = results.filter((item) => !thumbnails.notAThemeIds.includes(ovsxId(item)));
  const shown = listed.slice(0, visibleCount);
  const installedIds = new Set(importedThemes.map((theme) => theme.id));
  // Se liga a una constante para no perder el estrechamiento dentro de los callbacks del aviso.
  const previewed = preview.previewed;

  return (
    // El título lo pone el grupo de Apariencia que lo envuelve.
    <div className="flex flex-col gap-[10px] pt-[12px]">
      <p className="text-ui-md leading-[1.5] text-mg-sec">
        {t('settings.themeMarket.intro.start')} <b className="font-semibold text-mg-body2">{t('settings.themeMarket.preview')}</b>{' '}
        {t('settings.themeMarket.intro.middle')} <b className="font-semibold text-mg-body2">{t('settings.themeMarket.download')}</b>{' '}
        {t('settings.themeMarket.intro.end')}
      </p>
      <TextField
        value={query}
        onChange={setQuery}
        placeholder={t('settings.themeMarket.searchPlaceholder')}
        ariaLabel={t('settings.themeMarket.searchAria')}
      />

      {previewed !== null && (
        <PreviewBanner
          theme={previewed}
          onKeep={() => {
            onApplyImported(previewed);
            preview.forget();
          }}
          onDiscard={preview.discard}
        />
      )}

      {error !== null && <Note kind="err">{error}</Note>}
      {loading && <div className="text-ui-md text-mg-muted">{t('settings.themeMarket.searching')}</div>}
      {!loading && listed.length === 0 && error === null && (
        <div className="text-ui-md text-mg-muted">{t('settings.themeMarket.noResults')}</div>
      )}
      {query.trim().length < THEME_SEARCH_MIN_CHARS && listed.length > 0 && (
        <span className="text-ui-md text-mg-ter">{t('settings.themeMarket.mostDownloaded')}</span>
      )}

      {shown.length > 0 && (
        <ul className="grid gap-[12px] [grid-template-columns:repeat(auto-fill,minmax(300px,1fr))]">
          {shown.map((item) => (
            <ThemeCard
              key={ovsxId(item)}
              item={item}
              variants={thumbnails.byId[ovsxId(item)] ?? null}
              failed={thumbnails.failedIds.includes(ovsxId(item))}
              installedIds={installedIds}
              previewedId={previewed?.id ?? null}
              observe={thumbnails.observe}
              onPreview={preview.show}
              onDownload={(imported) => {
                onApplyImported(imported);
                preview.forget();
              }}
            />
          ))}
        </ul>
      )}

      {listed.length > visibleCount && (
        <button
          onClick={() => setVisibleCount((n) => n + VISIBLE_CARDS_STEP)}
          className={`self-center ${BUTTON_CLASS}`}
        >
          {t('settings.themeMarket.showMore', { count: listed.length - visibleCount })}
        </button>
      )}

      {importedThemes.length > 0 && (
        <div className="mt-[6px] flex flex-col gap-[8px]">
          <h4 className="text-ui-base font-medium text-mg-ter">{t('settings.themeMarket.downloadedHeading')}</h4>
          <ul className="grid gap-[12px] [grid-template-columns:repeat(auto-fill,minmax(300px,1fr))]">
            {importedThemes.map((imported) => (
              <ImportedThemeCard
                key={imported.id}
                theme={imported}
                active={imported.id === activeThemeId}
                onToggle={() => {
                  preview.forget();
                  onSelect(imported.id === activeThemeId ? null : imported.id);
                }}
                onRemove={() => onRemove(imported.id)}
                onReimport={() => reimport(imported)}
              />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}


interface ThemePreview {
  readonly previewed: ImportedTheme | null;
  readonly show: (theme: ImportedTheme) => void;
  readonly discard: () => void;
  // Olvida la previsualización sin restaurar: para cuando lo que sigue ya fija el tema (descargar el
  // previsualizado o activar otro descargado).
  readonly forget: () => void;
}

// Aplica un tema al DOM sin tocar los ajustes y sabe volver a lo guardado. El tema efectivo se recalcula
// siempre desde el store (no desde una copia congelada al previsualizar), para que descartar respete
// los cambios hechos entretanto.
// `applyCustomThemeTokens` deja un hint en localStorage: solo matar la app en medio de una
// previsualización lo deja desalineado (un fotograma del tema probado, que los ajustes corrigen al montar).
function useThemePreview(backgroundOpacity: number): ThemePreview {
  const [previewed, setPreviewed] = useState<ImportedTheme | null>(null);
  // La limpieza necesita saber si había algo previsualizado sin remontarse en cada cambio: un efecto con
  // dependencia se limpiaría al previsualizar el segundo tema y lo revertiría.
  const previewingRef = useRef(false);

  useEffect(() => {
    return () => {
      if (previewingRef.current) restoreSavedTheme();
    };
  }, []);

  const show = (theme: ImportedTheme): void => {
    previewingRef.current = true;
    setPreviewed(theme);
    applyResolvedTheme(theme.type);
    applyCustomThemeTokens(theme.tokens);
    applyBackgroundOpacity(backgroundOpacity);
    syncTitleBarOverlay();
  };

  const discard = (): void => {
    previewingRef.current = false;
    setPreviewed(null);
    restoreSavedTheme();
  };

  const forget = (): void => {
    previewingRef.current = false;
    setPreviewed(null);
  };

  return { previewed, show, discard, forget };
}

function restoreSavedTheme(): void {
  applyThemeFromSettings(useWorkbenchStore.getState().settings, systemPrefersDark());
}

// Sin este aviso, un tema aplicado y no persistido desaparecería al reiniciar sin que nadie entienda por qué.
function PreviewBanner({
  theme,
  onKeep,
  onDiscard,
}: {
  readonly theme: ImportedTheme;
  readonly onKeep: () => void;
  readonly onDiscard: () => void;
}): React.JSX.Element {
  const t = useT();
  return (
    <Note
      kind="info"
      actions={
        <>
          <button type="button" onClick={onDiscard} className={GHOST_BUTTON_CLASS}>
            {t('settings.themeMarket.discard')}
          </button>
          <button type="button" onClick={onKeep} className={PRIMARY_BUTTON_CLASS}>
            {t('settings.themeMarket.downloadAndUse')}
          </button>
        </>
      }
    >
      {t('settings.themeMarket.banner.start')} <b className="font-semibold">{theme.label}</b>
      {t('settings.themeMarket.banner.end')}
    </Note>
  );
}


interface ThemeThumbnails {
  readonly byId: Readonly<Record<string, readonly ImportedTheme[]>>; // variantes ya descargadas y mapeadas, por extension
  readonly failedIds: readonly string[]; // los que no se pudieron leer (se listan sin miniatura)
  readonly notAThemeIds: readonly string[]; // icon themes: no se pueden aplicar, se caen de la lista
  // Ref callback de cada tarjeta: registra su nodo en el observador de visibilidad.
  readonly observe: (element: HTMLElement | null, item: ThemeSearchItem) => void;
}

// Descarga y mapea el tema de cada tarjeta que entra en pantalla (no antes), con un pool de descargas y
// caché de módulo. Se cancela al desmontar.
function useThemeThumbnails(): ThemeThumbnails {
  const [byId, setById] = useState<Readonly<Record<string, readonly ImportedTheme[]>>>(() => Object.fromEntries(thumbnailCache));
  const [failedIds, setFailedIds] = useState<readonly string[]>(() => [...failedCache]);
  const [notAThemeIds, setNotAThemeIds] = useState<readonly string[]>(() => [...notAThemeCache]);
  const cancelledRef = useRef(false);
  const queueRef = useRef<ThemeSearchItem[]>([]);
  const runnersRef = useRef(0);
  const observerRef = useRef<IntersectionObserver | null>(null);
  const itemsRef = useRef(new WeakMap<Element, ThemeSearchItem>());

  useEffect(() => {
    cancelledRef.current = false;
    return () => {
      cancelledRef.current = true;
      // Lo que quedaba en cola no se pidió: se libera su marca para que la próxima apertura lo reintente.
      for (const item of queueRef.current) inFlight.delete(ovsxId(item));
      queueRef.current = [];
      observerRef.current?.disconnect();
      observerRef.current = null;
    };
  }, []);

  // Los errores se separan porque un icon theme no es un fallo: es una extensión que Open VSX
  // clasifica como tema sin serlo.
  const loadOne = async (item: ThemeSearchItem): Promise<void> => {
    const id = ovsxId(item);
    try {
      const fetched = await window.mage.fetchThemes({ namespace: item.namespace, name: item.name, version: item.version });
      // `tokenColors` viaja tal cual: es lo que consume el resaltador de sintaxis del chat.
      const variants = buildVariantThemes(item, fetched);
      thumbnailCache.set(id, variants);
      if (!cancelledRef.current) setById((current) => ({ ...current, [id]: variants }));
    } catch (err: unknown) {
      if (isNotAColorThemeError(err)) {
        notAThemeCache.add(id);
        if (!cancelledRef.current) setNotAThemeIds((current) => [...current, id]);
      } else {
        failedCache.add(id);
        if (!cancelledRef.current) setFailedIds((current) => [...current, id]);
      }
    } finally {
      inFlight.delete(id);
    }
  };

  const runner = async (): Promise<void> => {
    for (;;) {
      const next = queueRef.current.shift();
      if (next === undefined || cancelledRef.current) break;
      await loadOne(next);
    }
    runnersRef.current -= 1;
  };

  const enqueue = (item: ThemeSearchItem): void => {
    const id = ovsxId(item);
    if (thumbnailCache.has(id) || failedCache.has(id) || notAThemeCache.has(id) || inFlight.has(id)) return;
    inFlight.add(id);
    queueRef.current.push(item);
    while (runnersRef.current < THUMBNAIL_CONCURRENCY && queueRef.current.length > 0) {
      runnersRef.current += 1;
      void runner();
    }
  };

  const handleIntersect = (entries: readonly IntersectionObserverEntry[]): void => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observerRef.current?.unobserve(entry.target);
      const item = itemsRef.current.get(entry.target);
      if (item !== undefined) enqueue(item);
    }
  };

  const observe = (element: HTMLElement | null, item: ThemeSearchItem): void => {
    if (element === null || cancelledRef.current) return;
    // Sin IntersectionObserver (test o headless) se pide sin esperar: mejor descargar de más que dejar
    // la rejilla vacía para siempre.
    if (typeof IntersectionObserver !== 'function') {
      enqueue(item);
      return;
    }
    observerRef.current ??= new IntersectionObserver(handleIntersect, { rootMargin: OBSERVER_ROOT_MARGIN });
    itemsRef.current.set(element, item);
    observerRef.current.observe(element);
  };

  return { byId, failedIds, notAThemeIds, observe };
}

// Una extensión con varios temas ofrece elegir la variante con chips; la maqueta y las dos acciones
// (previsualizar y descargar) van con la elegida (por defecto, la primera).
function ThemeCard({
  item,
  variants,
  failed,
  installedIds,
  previewedId,
  observe,
  onPreview,
  onDownload,
}: {
  readonly item: ThemeSearchItem;
  readonly variants: readonly ImportedTheme[] | null;
  readonly failed: boolean;
  readonly installedIds: ReadonlySet<string>;
  readonly previewedId: string | null;
  readonly observe: (element: HTMLElement | null, item: ThemeSearchItem) => void;
  readonly onPreview: (imported: ImportedTheme) => void;
  readonly onDownload: (imported: ImportedTheme) => void;
}): React.JSX.Element {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const thumbnail = variants?.find((variant) => variant.id === selectedId) ?? variants?.[0] ?? null;
  const installed = thumbnail !== null && installedIds.has(thumbnail.id);
  const previewing = thumbnail !== null && previewedId === thumbnail.id;
  // Un tema que resuelve muy pocos colores da una maqueta enteramente de respaldo: es más honesto
  // enseñar «sin vista previa» que fingir una miniatura que no se parece. Se sigue pudiendo aplicar.
  const reliable = thumbnail !== null && hasReliableThumbnail(thumbnail.tokens);
  const t = useT();
  return (
    <li
      ref={(el) => observe(el, item)}
      className={`flex flex-col gap-[7px] rounded-mg-card border p-[8px] ${
        previewing ? 'border-mg-focus bg-mg-sel text-mg-sel-ink relative before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-mg-sel-mark' : 'border-mg-border-ctrl'
      }`}
    >
      {reliable && thumbnail !== null ? (
        <ThemePreviewMock theme={thumbnail} />
      ) : (
        <div className="flex h-[176px] items-center justify-center rounded-mg-ctl border border-dashed border-mg-border-subtle text-ui-xs text-mg-muted">
          {t(thumbnailStateKey(thumbnail !== null, failed))}
        </div>
      )}
      <span className="min-w-0">
        <span className="block truncate text-ui-lg text-mg-body">{item.displayName}</span>
        <span className="block truncate text-ui-2xs text-mg-ter">
          {t('settings.themeMarket.downloads', { downloads: formatInteger(item.downloadCount) })}
          {thumbnail !== null && ` · ${thumbnail.type}`}
        </span>
      </span>
      {variants !== null && variants.length > 1 && thumbnail !== null && (
        <VariantChips displayName={item.displayName} variants={variants} selectedId={thumbnail.id} onSelect={setSelectedId} />
      )}
      <div className="flex gap-[6px]">
        <button
          onClick={() => thumbnail !== null && onPreview(thumbnail)}
          disabled={thumbnail === null}
          data-tip={t('settings.themeMarket.previewTip')}
          className={`flex-1 ${BUTTON_CLASS} disabled:cursor-default disabled:text-mg-disabled disabled:hover:bg-transparent`}
        >
          {t('settings.themeMarket.preview')}
        </button>
        <button
          onClick={() => thumbnail !== null && onDownload(thumbnail)}
          disabled={thumbnail === null}
          data-tip={installed ? t('settings.themeMarket.redownloadTip') : t('settings.themeMarket.downloadTip')}
          className={`flex flex-1 items-center justify-center gap-[4px] ${installed ? BUTTON_CLASS : PRIMARY_BUTTON_CLASS}`}
        >
          {installed && <Icon name="check" size={11} className="text-mg-focus" />}
          {installed ? t('settings.themeMarket.downloaded') : t('settings.themeMarket.download')}
        </button>
      </div>
    </li>
  );
}

function VariantChips({
  displayName,
  variants,
  selectedId,
  onSelect,
}: {
  readonly displayName: string;
  readonly variants: readonly ImportedTheme[];
  readonly selectedId: string;
  readonly onSelect: (id: string) => void;
}): React.JSX.Element {
  const t = useT();
  return (
    <div role="group" aria-label={t('settings.themeMarket.variants')} className="flex flex-wrap gap-[4px]">
      {variants.map((variant) => {
        const selected = variant.id === selectedId;
        return (
          <button
            key={variant.id}
            type="button"
            aria-pressed={selected}
            onClick={() => onSelect(variant.id)}
            className={`rounded-mg-card border px-[7px] py-[2px] text-ui-xs transition-colors duration-90 ease-out ${
              selected ? 'border-mg-focus bg-mg-sel text-mg-sel-ink' : 'border-mg-border-ctrl text-mg-sec hover:bg-mg-hover'
            }`}
          >
            {variantName(variant.label, displayName)}
          </button>
        );
      })}
    </div>
  );
}

function thumbnailStateKey(loaded: boolean, failed: boolean): 'settings.themeMarket.thumbnail.loading' | 'settings.themeMarket.thumbnail.failed' | 'settings.themeMarket.thumbnail.none' {
  if (failed) return 'settings.themeMarket.thumbnail.failed';
  if (!loaded) return 'settings.themeMarket.thumbnail.loading';
  return 'settings.themeMarket.thumbnail.none';
}

// Tarjeta de un tema ya descargado: sus tokens están guardados, así que la miniatura no cuesta descarga.
// El borrado se confirma en el sitio, sin modal: un tema borrado hay que volver a buscarlo y descargarlo.
function ImportedThemeCard({
  theme,
  active,
  onToggle,
  onRemove,
  onReimport,
}: {
  readonly theme: ImportedTheme;
  readonly active: boolean;
  readonly onToggle: () => void;
  readonly onRemove: () => void;
  readonly onReimport: () => void;
}): React.JSX.Element {
  const [confirming, setConfirming] = useState(false);
  const reliable = hasReliableThumbnail(theme.tokens);
  const t = useT();
  return (
    <li
      className={`flex flex-col gap-[7px] rounded-mg-card border p-[8px] ${
        active ? 'border-mg-focus bg-mg-sel text-mg-sel-ink relative before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-mg-sel-mark' : 'border-mg-border-ctrl'
      }`}
    >
      <button
        onClick={onToggle}
        aria-pressed={active}
        aria-label={active ? t('settings.themeMarket.stopUsingAria', { theme: theme.label }) : t('settings.themeMarket.useAria', { theme: theme.label })}
        className="flex flex-col gap-[6px] text-left"
      >
        {reliable ? (
          <ThemePreviewMock theme={theme} />
        ) : (
          <div className="flex h-[176px] items-center justify-center rounded-mg-ctl border border-dashed border-mg-border-subtle text-ui-xs text-mg-muted">
            {t('settings.themeMarket.fewColors')}
          </div>
        )}
        <span className="flex min-w-0 items-center gap-[6px]">
          {active && <Icon name="check" size={12} className="text-mg-focus" />}
          <span className="truncate text-ui-lg text-mg-body">{theme.label}</span>
          {active && <span className="shrink-0 text-ui-sm font-semibold text-mg-focus">{t('settings.themeMarket.inUse')}</span>}
          <span className="ml-auto shrink-0 text-ui-sm text-mg-ter">{theme.type}</span>
        </span>
      </button>
      {canReimportTheme(theme) && (
        <button
          onClick={onReimport}
          data-theme-reimport="true"
          data-tip={t('settings.appearance.reimportTip')}
          className={`self-start ${BUTTON_CLASS}`}
        >
          {t('settings.appearance.reimport')}
        </button>
      )}
      {confirming ? (
        <InlineConfirm
          text={t('settings.themeMarket.confirmRemove')}
          confirmLabel={t('settings.themeMarket.remove')}
          cancelLabel={t('settings.themeMarket.cancel')}
          onConfirm={onRemove}
          onCancel={() => setConfirming(false)}
        />
      ) : (
        <button
          onClick={() => setConfirming(true)}
          aria-label={t('settings.themeMarket.removeAria', { theme: theme.label })}
          className="flex items-center gap-[5px] self-start rounded-mg-ctl px-[6px] py-[3px] text-ui-sm text-mg-muted transition-colors duration-90 ease-out hover:bg-mg-hover hover:text-mg-danger"
        >
          <Icon name="trash" size={12} />
          {t('settings.themeMarket.remove')}
        </button>
      )}
    </li>
  );
}

// Maqueta de la app en pequeño con los colores ya mapeados del tema (no los de Mage): pestañas, lista de
// conversaciones, burbuja, respuesta y código resaltado con los `tokenColors` del propio tema.
function ThemePreviewMock({ theme }: { readonly theme: ImportedTheme }): React.JSX.Element {
  // El respaldo de cada pieza encadena otros tokens del mismo tema antes del token de Mage: un tema con
  // `colors` escueto sigue saliendo con sus colores.
  const tok = (names: readonly string[], fallback: string): string =>
    names.map((name) => theme.tokens[name]).find((value) => value !== undefined) ?? fallback;
  const windowBg = tok(['--color-mg-window'], 'var(--color-mg-window)');
  const panel = tok(['--color-mg-panel', '--color-mg-window'], 'var(--color-mg-panel)');
  const block = tok(['--color-mg-block', '--color-mg-panel'], 'var(--color-mg-block)');
  const border = tok(['--color-mg-border', '--color-mg-border-subtle'], 'var(--color-mg-border)');
  const subtle = tok(['--color-mg-border-subtle', '--color-mg-border'], 'var(--color-mg-border)');
  const body = tok(['--color-mg-body', '--color-mg-text'], 'var(--color-mg-body)');
  const secondary = tok(['--color-mg-sec', '--color-mg-body'], 'var(--color-mg-sec)');
  const accent = tok(['--color-mg-focus', '--color-mg-body'], 'var(--color-mg-focus)');
  const selection = tok(['--color-mg-sel', '--color-mg-panel'], 'var(--color-mg-sel)');
  const code = tok(['--color-mg-code', '--color-mg-panel'], 'var(--color-mg-code)');
  // Colores reales del resaltado del tema; si no los declara, se cae a los de UI (nunca a inventados).
  const syntax = pickPreviewSyntaxColors(theme.tokenColors);
  const keyword = syntax.keyword ?? accent;
  const literal = syntax.string ?? body;
  const comment = syntax.comment ?? secondary;

  return (
    <div
      aria-hidden
      className="flex h-[176px] flex-col overflow-hidden rounded-mg-ctl border"
      style={{ background: windowBg, borderColor: border }}
    >
      <div className="flex shrink-0 items-end gap-[2px] px-[3px] pt-[3px]" style={{ background: panel }}>
        <span className="h-[13px] w-[34%] rounded-t-[3px] border-b-0 px-[3px] pt-[3px]" style={{ background: windowBg }}>
          <span className="block h-[3px] w-[70%] rounded-full" style={{ background: body }} />
        </span>
        <span className="h-[11px] w-[26%] rounded-t-[3px] px-[3px] pt-[3px]" style={{ background: block }}>
          <span className="block h-[3px] w-[60%] rounded-full" style={{ background: secondary }} />
        </span>
        <span className="h-[11px] w-[22%] rounded-t-[3px] px-[3px] pt-[3px]" style={{ background: block }}>
          <span className="block h-[3px] w-[70%] rounded-full" style={{ background: secondary }} />
        </span>
      </div>

      <div className="flex min-h-0 flex-1 gap-[4px] p-[4px]">
        <div className="flex w-[27%] flex-col gap-[3px] rounded-[3px] p-[3px]" style={{ background: panel }}>
          <span className="h-[4px] w-[55%] rounded-full" style={{ background: accent }} />
          <span className="rounded-[2px] p-[3px_2px]" style={{ background: selection }}>
            <span className="block h-[3px] w-[85%] rounded-full" style={{ background: body }} />
          </span>
          <span className="h-[3px] w-[70%] rounded-full" style={{ background: secondary }} />
          <span className="h-[3px] w-[80%] rounded-full" style={{ background: secondary }} />
          <span className="h-[3px] w-[60%] rounded-full" style={{ background: secondary }} />
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-[4px]">
          <span className="ml-auto flex w-[58%] flex-col gap-[2px] rounded-[4px] p-[4px]" style={{ background: selection }}>
            <span className="block h-[3px] w-[85%] rounded-full" style={{ background: body }} />
            <span className="block h-[3px] w-[55%] rounded-full" style={{ background: body }} />
          </span>
          <span className="h-[3px] w-[92%] rounded-full" style={{ background: body }} />
          <span className="h-[3px] w-[78%] rounded-full" style={{ background: body }} />
          <span
            className="flex flex-col gap-[3px] rounded-[4px] border p-[4px]"
            style={{ background: code, borderColor: subtle }}
          >
            <span className="flex gap-[3px]">
              <span className="h-[3px] w-[22%] rounded-full" style={{ background: keyword }} />
              <span className="h-[3px] w-[34%] rounded-full" style={{ background: literal }} />
            </span>
            <span className="flex gap-[3px]">
              <span className="h-[3px] w-[14%] rounded-full" style={{ background: keyword }} />
              <span className="h-[3px] w-[46%] rounded-full" style={{ background: body }} />
            </span>
            <span className="h-[3px] w-[52%] rounded-full" style={{ background: comment }} />
          </span>
          <span className="mt-auto flex h-[16px] items-center rounded-[4px] border px-[4px]" style={{ background: block, borderColor: subtle }}>
            <span className="h-[3px] w-[40%] rounded-full" style={{ background: secondary }} />
            <span className="ml-auto h-[8px] w-[8px] rounded-[2px]" style={{ background: accent }} />
          </span>
        </div>
      </div>
    </div>
  );
}

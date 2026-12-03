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

// Tienda de temas de VS Code (Open VSX): busqueda, exploracion por paginas, PREVISUALIZAR (aplica en
// vivo sin guardar) y DESCARGAR (guarda y activa), mas la gestion de los ya descargados.
//
// Tres decisiones de esta pantalla, todas por medida y no por gusto:
//   1. La miniatura de un tema cuesta un .vsix entero, asi que solo se pide la de las tarjetas que
//      ENTRAN EN PANTALLA (IntersectionObserver) — antes se pedian las 24 de golpe.
//   2. Lo descargado se cachea A NIVEL DE MODULO: cerrar y reabrir Ajustes ya no vuelve a bajarlo.
//   3. Probar un tema ya NO lo persiste. Antes cualquier tema que se tocaba acababa en
//      app-settings.json (con sus tokenColors), que es parte de por que ese fichero crecio tanto.

// Retraso del debounce de busqueda de temas (ms) y minimo de caracteres para buscar. Por debajo del
// minimo NO se deja la lista vacia: se piden los temas mas descargados (A11).
const THEME_SEARCH_DEBOUNCE_MS = 350;
const THEME_SEARCH_MIN_CHARS = 2;
// Tarjetas visibles de entrada y cuantas anade cada "Mostrar mas". La busqueda trae una pagina grande
// (ver SEARCH_PAGE_SIZE en themeMarketService); revelarla por trozos evita una rejilla de 100 tarjetas
// que no se pueden ojear.
const INITIAL_VISIBLE_CARDS = 12;
const VISIBLE_CARDS_STEP = 12;
// Margen con el que el observador considera "visible" una tarjeta: se adelanta a la descarga medio
// scroll, asi la miniatura suele estar lista cuando la tarjeta entra de verdad.
const OBSERVER_ROOT_MARGIN = '300px';
// Descargas de .vsix en vuelo a la vez. Cuatro va holgado sin maltratar a Open VSX, que es un registro
// comunitario y gratuito.
const THUMBNAIL_CONCURRENCY = 4;

// Id estable de una extension de la busqueda (namespace.name), usado para sus thumbnails. Coincide con el id de
// su PRIMERA variante (ver `variantThemeId`).
function ovsxId(item: ThemeSearchItem): string {
  return `ovsx:${item.namespace}.${item.name}`;
}

// --- Caches de modulo ---------------------------------------------------------------------------
// Viven fuera de React A PROPOSITO: Ajustes se monta y desmonta cada vez que se abre el dialogo, y sin
// esto cada apertura volvia a bajar los mismos .vsix. Se pierden al recargar la ventana, que es
// exactamente la vida util que tiene sentido para un catalogo remoto.
// Una extension puede traer varios temas: se guarda la lista de variantes, en el orden del manifest.
const thumbnailCache = new Map<string, readonly ImportedTheme[]>();
const failedCache = new Set<string>();
const notAThemeCache = new Set<string>();
const inFlight = new Set<string>();
// Resultados de busqueda por query normalizada (la vacia son "los mas descargados").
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

  // Busqueda con debounce; se cancela el resultado si el query cambia (guard `active`). Con menos de
  // THEME_SEARCH_MIN_CHARS se busca en VACIO -> el servicio devuelve los mas descargados. Una query ya
  // buscada sale de la cache sin red ni parpadeo de "Buscando…".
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

  // Open VSX mete los ICON THEMES en `category=Themes`, y un icon theme no tiene `contributes.themes`:
  // no se puede aplicar. Medido el 2026-09-17 contra el registro real: 4 de los 24 primeros resultados.
  // Se caen de la lista en cuanto se sabe que no traen tema de color.
  const listed = results.filter((item) => !thumbnails.notAThemeIds.includes(ovsxId(item)));
  const shown = listed.slice(0, visibleCount);
  const installedIds = new Set(importedThemes.map((theme) => theme.id));
  // Se liga a una constante para no perder el estrechamiento dentro de los callbacks del aviso.
  const previewed = preview.previewed;

  return (
    // El título lo pone el grupo de Apariencia que lo envuelve.
    <div className="flex flex-col gap-[10px] pt-[12px]">
      <p className="text-[11px] leading-[1.5] text-mg-sec">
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
      {loading && <div className="text-[11px] text-mg-muted">{t('settings.themeMarket.searching')}</div>}
      {!loading && listed.length === 0 && error === null && (
        <div className="text-[11px] text-mg-muted">{t('settings.themeMarket.noResults')}</div>
      )}
      {query.trim().length < THEME_SEARCH_MIN_CHARS && listed.length > 0 && (
        <span className="text-[11px] text-mg-ter">{t('settings.themeMarket.mostDownloaded')}</span>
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
          <h4 className="text-[12px] font-medium text-mg-ter">{t('settings.themeMarket.downloadedHeading')}</h4>
          {/* Los descargados YA traen sus `tokens`, asi que su miniatura es exactamente la misma que la
              de la tienda y no cuesta ni una descarga. */}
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

// --- Previsualizacion en vivo -------------------------------------------------------------------

interface ThemePreview {
  readonly previewed: ImportedTheme | null;
  readonly show: (theme: ImportedTheme) => void;
  readonly discard: () => void;
  // Olvida la previsualizacion SIN restaurar: para cuando lo que viene detras ya fija el tema (se
  // descarga el tema previsualizado, o se activa otro de los descargados).
  readonly forget: () => void;
}

// Aplica un tema al DOM sin tocar los ajustes, y sabe volver a lo guardado. El tema efectivo se
// recalcula SIEMPRE desde el store (no desde una copia congelada al previsualizar), asi descartar
// respeta cualquier cambio que se haya hecho mientras tanto.
//
// Nota: `applyCustomThemeTokens` deja un hint en localStorage para pintar sin parpadeo en el siguiente
// arranque. Descartar (o cerrar Ajustes) lo reescribe, asi que el unico caso en que el hint queda
// desalineado es matar la app EN MEDIO de una previsualizacion: se ve un frame del tema probado y el
// settings real lo corrige al montar. No compensa mas maquinaria.
function useThemePreview(backgroundOpacity: number): ThemePreview {
  const [previewed, setPreviewed] = useState<ImportedTheme | null>(null);
  // El efecto de limpieza necesita saber si habia algo previsualizado SIN volver a montarse en cada
  // cambio (un efecto con dependencia se limpiaria al previsualizar el segundo tema y lo revertiria).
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

// Reaplica el tema que dicen los ajustes GUARDADOS (base o descargado activo).
function restoreSavedTheme(): void {
  applyThemeFromSettings(useWorkbenchStore.getState().settings, systemPrefersDark());
}

// Aviso fijo mientras hay un tema probado sin guardar: sin el, un tema aplicado y no persistido
// desapareceria al reiniciar sin que nadie entienda por que.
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

// --- Miniaturas bajo demanda ---------------------------------------------------------------------

interface ThemeThumbnails {
  readonly byId: Readonly<Record<string, readonly ImportedTheme[]>>; // variantes ya descargadas y mapeadas, por extension
  readonly failedIds: readonly string[]; // los que no se pudieron leer (se listan sin miniatura)
  readonly notAThemeIds: readonly string[]; // icon themes: no se pueden aplicar, se caen de la lista
  // Ref callback de cada tarjeta: registra su nodo en el observador de visibilidad.
  readonly observe: (element: HTMLElement | null, item: ThemeSearchItem) => void;
}

// Descarga y mapea el tema de cada tarjeta que ENTRA EN PANTALLA (no antes) para poder pintar su
// miniatura, con un pool de N descargas a la vez y cache de modulo. Se cancela al desmontar.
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
      // Lo que quedaba en cola no se pidio nunca: se libera su marca para que la proxima apertura
      // pueda volver a intentarlo.
      for (const item of queueRef.current) inFlight.delete(ovsxId(item));
      queueRef.current = [];
      observerRef.current?.disconnect();
      observerRef.current = null;
    };
  }, []);

  // Una miniatura: pide, mapea y guarda en cache + estado. Los errores se separan porque un ICON THEME
  // no es un fallo, es una extension que Open VSX clasifica como tema sin serlo.
  const loadOne = async (item: ThemeSearchItem): Promise<void> => {
    const id = ovsxId(item);
    try {
      const fetched = await window.mage.fetchThemes({ namespace: item.namespace, name: item.name, version: item.version });
      // `tokenColors` viaja TAL CUAL (F4): es lo que come el resaltador de sintaxis del chat.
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

  // Pool de tamaño fijo: cada corredor tira de la misma cola hasta vaciarla.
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
    // Sin IntersectionObserver (entorno de test/headless) se pide sin esperar: mejor descargar de mas
    // que quedarse con la rejilla vacia para siempre.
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

// --- Tarjetas -------------------------------------------------------------------------------------

// Tarjeta de un tema del listado: vista previa grande (maqueta pintada con los colores reales del
// tema) + nombre/descargas + las DOS acciones separadas. Una extension con varios temas ofrece elegir la
// variante con chips; la maqueta y las dos acciones van con la elegida (por defecto, la primera).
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
  // Un tema que resuelve muy pocos colores da una maqueta enteramente de respaldo: enseñar "sin vista
  // previa" es mas honesto que fingir una miniatura que no se parece al tema (Ronda 3, item 3). Se
  // sigue pudiendo aplicar: lo que falta es el preview, no el tema.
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
        <div className="flex h-[176px] items-center justify-center rounded-mg-ctl border border-dashed border-mg-border-subtle text-[10px] text-mg-muted">
          {t(thumbnailStateKey(thumbnail !== null, failed))}
        </div>
      )}
      <span className="min-w-0">
        <span className="block truncate text-[11.5px] text-mg-body">{item.displayName}</span>
        <span className="block truncate text-[9.5px] text-mg-ter">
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

// Fila de chips para elegir la variante de una extension con varios temas.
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
            className={`rounded-mg-card border px-[7px] py-[2px] text-[10px] transition-colors duration-90 ease-out ${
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

// Texto del hueco sin miniatura: cargando, ilegible o sin colores suficientes para una vista previa fiable.
function thumbnailStateKey(loaded: boolean, failed: boolean): 'settings.themeMarket.thumbnail.loading' | 'settings.themeMarket.thumbnail.failed' | 'settings.themeMarket.thumbnail.none' {
  if (failed) return 'settings.themeMarket.thumbnail.failed';
  if (!loaded) return 'settings.themeMarket.thumbnail.loading';
  return 'settings.themeMarket.thumbnail.none';
}

// Tarjeta de un tema YA DESCARGADO. Misma vista previa que la tienda —los tokens ya estan guardados,
// asi que no cuesta ni una descarga— mas el estado activo y el borrado.
//
// El borrado pide confirmacion EN SITIO (sin modal, que para esto es desproporcionado): un tema
// borrado hay que volver a buscarlo y descargarlo.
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
          <div className="flex h-[176px] items-center justify-center rounded-mg-ctl border border-dashed border-mg-border-subtle text-[10px] text-mg-muted">
            {t('settings.themeMarket.fewColors')}
          </div>
        )}
        <span className="flex min-w-0 items-center gap-[6px]">
          {active && <Icon name="check" size={12} className="text-mg-focus" />}
          <span className="truncate text-[11.5px] text-mg-body">{theme.label}</span>
          {active && <span className="shrink-0 text-[10.5px] font-semibold text-mg-focus">{t('settings.themeMarket.inUse')}</span>}
          <span className="ml-auto shrink-0 text-[10.5px] text-mg-ter">{theme.type}</span>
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
          className="flex items-center gap-[5px] self-start rounded-mg-ctl px-[6px] py-[3px] text-[10.5px] text-mg-muted transition-colors duration-90 ease-out hover:bg-mg-hover hover:text-mg-danger"
        >
          <Icon name="trash" size={12} />
          {t('settings.themeMarket.remove')}
        </button>
      )}
    </li>
  );
}

// Maqueta de la app en pequeño, pintada con los colores YA MAPEADOS del tema (no con los de Mage).
// Reproduce lo que el usuario mira de verdad —barra de pestañas, lista de conversaciones, burbuja,
// respuesta y bloque de codigo resaltado con los tokenColors del propio tema— porque la maqueta
// anterior, tres barras de color, no dejaba distinguir un tema de otro. Solo presentacion.
function ThemePreviewMock({ theme }: { readonly theme: ImportedTheme }): React.JSX.Element {
  // El respaldo de cada pieza encadena OTROS tokens del mismo tema antes del token de Mage (Ronda 3,
  // item 3): asi un tema con `colors` escueto sigue saliendo con SUS colores.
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
      {/* Barra de pestañas: una activa (fondo de ventana) y dos en reposo. */}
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
        {/* Lista de conversaciones, con la activa resaltada. */}
        <div className="flex w-[27%] flex-col gap-[3px] rounded-[3px] p-[3px]" style={{ background: panel }}>
          <span className="h-[4px] w-[55%] rounded-full" style={{ background: accent }} />
          <span className="rounded-[2px] p-[3px_2px]" style={{ background: selection }}>
            <span className="block h-[3px] w-[85%] rounded-full" style={{ background: body }} />
          </span>
          <span className="h-[3px] w-[70%] rounded-full" style={{ background: secondary }} />
          <span className="h-[3px] w-[80%] rounded-full" style={{ background: secondary }} />
          <span className="h-[3px] w-[60%] rounded-full" style={{ background: secondary }} />
        </div>

        {/* Chat: burbuja del usuario, respuesta y bloque de codigo con colores de sintaxis reales. */}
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
          {/* Caja de escritura. */}
          <span className="mt-auto flex h-[16px] items-center rounded-[4px] border px-[4px]" style={{ background: block, borderColor: subtle }}>
            <span className="h-[3px] w-[40%] rounded-full" style={{ background: secondary }} />
            <span className="ml-auto h-[8px] w-[8px] rounded-[2px]" style={{ background: accent }} />
          </span>
        </div>
      </div>
    </div>
  );
}

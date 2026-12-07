import { EFFORT_LEVELS, isPermissionMode, PERMISSION_MODES, type PermissionMode } from '@shared/ipc';
import { AGY_PERMISSION_MODES, AGY_PROVIDER_ID, CLAUDE_PROVIDER_ID, CODEX_PROVIDER_ID, RUNTIME_PERMISSION_MODES, runsOnMageRuntime } from '@shared/providers';
import { codexPermissionPreset } from '@shared/codexPermissions';
import { t } from '../i18n/uiLanguage';

// Datos PUROS de los selectores de pasos: modo de permiso y esfuerzo se eligen con un deslizador de pasos
// (`StepSlider`); aquí viven sus pasos, etiquetas y el mapeo posición ↔ valor, sin nada de React.

export interface SliderStep {
  readonly value: string;
  readonly label: string;
  // Lo que hace el paso, con las palabras de su proveedor (los modos de permiso); sin ella, solo la etiqueta.
  readonly description?: string;
}


// Paso cuya etiqueta se traduce al LEERLA: hay pasos que son constantes del módulo (o que PromptBar memoiza) y su
// etiqueta tiene que seguir al idioma activo, no al del momento en que se crearon.
function translatedStep(value: string, label: () => string, description?: () => string | null): SliderStep {
  return {
    value,
    get label() {
      return label();
    },
    get description() {
      return description?.() ?? undefined;
    },
  };
}

// Los pasos como opciones de un desplegable, con la explicación de cada uno si la tiene.
export function stepOptions(steps: readonly SliderStep[]): readonly { readonly value: string; readonly label: string; readonly description?: string }[] {
  return steps.map((step) => (step.description === undefined ? { value: step.value, label: step.label } : { value: step.value, label: step.label, description: step.description }));
}

// Posicion de un valor en los pasos, o -1 si no esta (un modo desconocido que reporta el CLI).
export function stepIndexOf(steps: readonly SliderStep[], value: string): number {
  return steps.findIndex((step) => step.value === value);
}

// Valor del paso en una posicion. Una posicion fuera de rango es un bug del llamante: falla con el valor.
export function stepValueAt(steps: readonly SliderStep[], index: number): string {
  const step = steps[index];
  if (step === undefined) throw new Error(`Posicion de paso invalida: ${JSON.stringify(index)} (hay ${steps.length} pasos)`);
  return step.value;
}

// --- Esfuerzo -------------------------------------------------------------------------------------

type EffortStepLabelKey =
  | 'prompt.effort.step.auto'
  | 'prompt.effort.step.low'
  | 'prompt.effort.step.medium'
  | 'prompt.effort.step.high'
  | 'prompt.effort.step.xhigh'
  | 'prompt.effort.step.max'
  | 'prompt.effort.step.ultra';

// '' = sin fijar -> default del CLI ("Auto"), siempre a la izquierda del todo. Guarda la CLAVE: se traduce al pintar.
const EFFORT_STEP_LABEL_KEY: Readonly<Record<string, EffortStepLabelKey>> = {
  '': 'prompt.effort.step.auto',
  low: 'prompt.effort.step.low',
  medium: 'prompt.effort.step.medium',
  high: 'prompt.effort.step.high',
  xhigh: 'prompt.effort.step.xhigh',
  max: 'prompt.effort.step.max',
  ultra: 'prompt.effort.step.ultra',
};

// Etiqueta de un nivel de esfuerzo; un nivel que Mage no conoce se enseña con su nombre crudo.
export function effortStepLabel(value: string): string {
  const key = EFFORT_STEP_LABEL_KEY[value];
  return key === undefined ? value : t(key);
}

// Pasos de esfuerzo de un proveedor: 'Auto' y sus niveles (Claude, los cinco de `EFFORT_LEVELS`; `agy`, tres).
export function effortSteps(levels: readonly string[] = EFFORT_LEVELS): readonly SliderStep[] {
  return ['', ...levels].map((value) => ({ value, label: effortStepLabel(value) }));
}

// --- Modo de permiso ------------------------------------------------------------------------------

// Cada modo con el NOMBRE y la EXPLICACIÓN de su proveedor: el mismo id (`auto`) significa cosas distintas en cada uno.
// Guarda las CLAVES: se traducen al pintar. Medido:
//   - Claude 2.1.333: los nombres de su tabla de modos (Manual, Plan, Accept edits, Auto, Bypass Permissions); el CLI no
//     trae explicación por modo, así que la explicación es la de lo que hace cada uno. El runtime propio usa estos.
//   - agy 1.5.24: `session/new.modes.availableModes` (nombre y descripción de cada uno; agy los da en inglés).
//   - Codex 0.164.0: `permissionProfile/list` da solo los ids (`description: null`); el nombre y la explicación son los
//     de sus tres presets (Read Only, Default y Full Access), que van en su binario. Full Access es acceso total y
//     nunca pide aprobación (`:danger-full-access|never`).
const CLAUDE_MODE_TEXT = {
  default: { label: 'prompt.permission.mode.default', description: 'prompt.permission.claude.default' },
  acceptEdits: { label: 'prompt.permission.mode.acceptEdits', description: 'prompt.permission.claude.acceptEdits' },
  plan: { label: 'prompt.permission.mode.plan', description: 'prompt.permission.claude.plan' },
  auto: { label: 'prompt.permission.mode.auto', description: 'prompt.permission.claude.auto' },
  bypassPermissions: { label: 'prompt.permission.mode.bypassPermissions', description: 'prompt.permission.claude.bypassPermissions' },
} as const;
const AGY_MODE_TEXT = {
  default: { label: 'prompt.permission.agy.default.label', description: 'prompt.permission.agy.default.description' },
  acceptEdits: { label: 'prompt.permission.agy.acceptEdits.label', description: 'prompt.permission.agy.acceptEdits.description' },
  auto: { label: 'prompt.permission.agy.auto.label', description: 'prompt.permission.agy.auto.description' },
  plan: { label: 'prompt.permission.agy.plan.label', description: 'prompt.permission.agy.plan.description' },
} as const;
const CODEX_FULL_ACCESS = codexPermissionPreset(':danger-full-access', 'never');
const CODEX_MODE_TEXT = {
  ':read-only': { label: 'prompt.permission.codex.readOnly', description: 'prompt.permission.codex.readOnlyDescription' },
  ':workspace': { label: 'prompt.permission.codex.workspace', description: 'prompt.permission.codex.workspaceDescription' },
  [CODEX_FULL_ACCESS]: { label: 'prompt.permission.codex.dangerFullAccess', description: 'prompt.permission.codex.dangerFullAccessDescription' },
} as const;
type ModeText = (typeof CLAUDE_MODE_TEXT)[keyof typeof CLAUDE_MODE_TEXT] | (typeof AGY_MODE_TEXT)[keyof typeof AGY_MODE_TEXT] | (typeof CODEX_MODE_TEXT)[keyof typeof CODEX_MODE_TEXT];

function modeTextTable(provider: string): Readonly<Record<string, ModeText>> {
  if (provider === AGY_PROVIDER_ID) return AGY_MODE_TEXT;
  if (provider === CODEX_PROVIDER_ID) return CODEX_MODE_TEXT;
  return CLAUDE_MODE_TEXT;
}

function modeText(provider: string, mode: string): ModeText | null {
  const table = modeTextTable(provider);
  return Object.hasOwn(table, mode) ? (table[mode] ?? null) : null;
}

// Nombre de un modo en su proveedor (Claude y el runtime propio, agy o Codex); uno que no conoce, con su nombre crudo.
export function permissionModeLabelFor(provider: string, mode: string): string {
  const text = modeText(provider, mode);
  return text === null ? mode : t(text.label);
}

// Explicación de un modo en su proveedor, o null si Mage no lo conoce.
export function permissionModeDescriptionFor(provider: string, mode: string): string | null {
  const text = modeText(provider, mode);
  return text === null ? null : t(text.description);
}

function providerModeStep(provider: string, mode: string): SliderStep {
  return translatedStep(mode, () => permissionModeLabelFor(provider, mode), () => permissionModeDescriptionFor(provider, mode));
}

// De «mas control» a «mas autonomia». NO es el orden del ciclo de Shift+Tab (`PERMISSION_MODES`): ahi el
// orden es historico; en el deslizador tiene que leerse como una escala.
export const PERMISSION_SLIDER_ORDER: readonly PermissionMode[] = ['plan', 'default', 'acceptEdits', 'auto', 'bypassPermissions'];

// Los mismos cinco modos que el ciclo, ni uno mas ni uno menos (si `PERMISSION_MODES` gana uno, esto avisa).
if (PERMISSION_SLIDER_ORDER.length !== PERMISSION_MODES.length) {
  throw new Error(`PERMISSION_SLIDER_ORDER (${PERMISSION_SLIDER_ORDER.length}) no casa con PERMISSION_MODES (${PERMISSION_MODES.length})`);
}

export const permissionSteps: readonly SliderStep[] = PERMISSION_SLIDER_ORDER.map((mode) => providerModeStep(CLAUDE_PROVIDER_ID, mode));

// Etiqueta del modo por defecto de Ajustes: '' = el de la cuenta, y despues los cinco modos del chat.
export function defaultPermissionModeAccountLabel(): string {
  return t('prompt.permission.mode.fromAccount');
}
export const defaultPermissionSteps: readonly SliderStep[] = [translatedStep('', defaultPermissionModeAccountLabel), ...permissionSteps];

// Nombre de un modo sin saber el proveedor (los avisos del hilo): el de Claude, o el de Codex para sus perfiles. Un
// modo que Mage no ofrece (el CLI puede estar en `dontAsk`) se enseña con su nombre crudo.
export function permissionModeLabel(mode: string): string {
  if (isPermissionMode(mode)) return permissionModeLabelFor(CLAUDE_PROVIDER_ID, mode);
  return permissionModeLabelFor(CODEX_PROVIDER_ID, mode);
}

// --- Modos leidos del CLI (respuesta 18) ----------------------------------------------------------

// Proveedores con selector de modo: Claude (su `--permission-mode`), Codex (sus perfiles, sin verificar) y
// los del runtime propio de Mage (los cinco modos de Mage, sin CLI que sondear) y agy (sus cuatro modos por ACP).
export function hasPermissionModes(providerId: string): boolean {
  return providerId === 'claude' || providerId === 'codex' || providerId === AGY_PROVIDER_ID || runsOnMageRuntime(providerId);
}

// Modos que rota Shift+Tab en una pestaña: el runtime siempre los cinco; agy, sus cuatro; Claude, los que exponga su CLI.
export function permissionCycleForProvider(providerId: string, claudeModes: readonly string[] | null): readonly string[] {
  if (runsOnMageRuntime(providerId)) return RUNTIME_PERMISSION_MODES;
  if (providerId === AGY_PROVIDER_ID) return AGY_PERMISSION_MODES;
  return providerId === 'claude' ? permissionCycleFor(claudeModes) : [];
}

// Modo en el que arranca una pestaña sin modo elegido: el que pregunta, tambien en agy (su modo `default` por ACP).
export function defaultModeOf(_providerId: string): string {
  return 'default';
}

// Codex sin modo elegido: Mage no le manda `permissions` y el hilo arranca en `:read-only` (medido en
// `spike/codex-sandbox-spike.mjs`, codex-cli 0.164.0). Se queda así por defecto, como Claude, que también pregunta
// antes de editar, y la pestaña lo enseña con un clic para pasar a `:workspace`.
export const CODEX_DEFAULT_PROFILE = ':read-only';
export const CODEX_WRITE_PROFILE = ':workspace';

export function effectiveCodexMode(mode: string | undefined): string {
  return mode === undefined || mode === '' ? CODEX_DEFAULT_PROFILE : mode;
}

// Pasos de agy: los modos que ofrece (los de su `session/new`, sin `auto` donde no funciona su sandbox de terminal), en
// la escala de siempre; sin saberlos aún, los cuatro de ACP (`bypassPermissions` no existe en agy).
export function agyPermissionStepsFor(modes: readonly string[] | null): readonly SliderStep[] {
  const offered = modes === null ? AGY_PERMISSION_MODES : AGY_PERMISSION_MODES.filter((mode) => modes.includes(mode));
  return offered.map((mode) => providerModeStep(AGY_PROVIDER_ID, mode));
}

// Los tres perfiles de serie de `codex app-server` (`permissionProfile/list`, medido en 0.164.0): los de Ajustes antes de
// que Codex se haya sondeado.
export const CODEX_BUILTIN_PROFILES: readonly string[] = [':read-only', ':workspace', ':danger-full-access'];

// Pasos del deslizador con los modos QUE EXPONE el CLI: los conocidos en su escala de siempre y los
// nuevos detras, con su nombre crudo. null (el CLI no contesto) = la lista fija de Mage.
export function permissionStepsFor(cliModes: readonly string[] | null): readonly SliderStep[] {
  if (cliModes === null) return permissionSteps;
  const known = PERMISSION_SLIDER_ORDER.filter((mode) => cliModes.includes(mode));
  const unknown = cliModes.filter((mode) => !isPermissionMode(mode));
  return [...known, ...unknown].map((mode) => providerModeStep(CLAUDE_PROVIDER_ID, mode));
}

// Orden del ciclo de Shift+Tab con los modos del CLI (el historico, y los nuevos al final).
export function permissionCycleFor(cliModes: readonly string[] | null): readonly string[] {
  if (cliModes === null) return PERMISSION_MODES;
  return [...PERMISSION_MODES.filter((mode) => cliModes.includes(mode)), ...cliModes.filter((mode) => !isPermissionMode(mode))];
}

// Pasos de Codex: sus perfiles, en el orden que los da (de menos a mas acceso), como sus presets: el de acceso total va
// sin aprobaciones (Full Access). Un perfil propio del usuario sale con su id. Sin sondeo, ninguno.
export function codexPermissionSteps(profiles: readonly string[] | null): readonly SliderStep[] {
  return (profiles ?? []).map((profile) => providerModeStep(CODEX_PROVIDER_ID, profile === ':danger-full-access' ? CODEX_FULL_ACCESS : profile));
}

// Donde nace el popover respecto a su chip. El alto real no se conoce hasta montarlo (depende de si
// lleva nota), asi que el alto ESTIMADO solo decide el lado. Debajo se ancla por `top`; encima, por
// `bottom` —el borde que toca al chip—, para que un popover mas bajo que la estimacion no quede
// despegado (medido con verify:gui: 29 y 52 px de hueco anclando por `top`).
export function stepSliderAnchor(
  trigger: { readonly top: number; readonly bottom: number },
  estimatedHeight: number,
  viewportHeight: number,
  gap: number,
): { readonly top: number } | { readonly bottom: number } {
  if (trigger.bottom + estimatedHeight + gap <= viewportHeight) return { top: trigger.bottom + gap };
  return { bottom: viewportHeight - trigger.top + gap };
}

// Geometria del popover: ancho fijo, alto ESTIMADO (solo decide el lado), hueco con el chip y margen
// minimo con los bordes de la ventana.
export const STEP_SLIDER_POPOVER = { widthPx: 264, estimatedHeightPx: 150, gapPx: 4, viewportMarginPx: 8 } as const;

export interface StepSliderPlacement {
  readonly left: number;
  readonly anchor: { readonly top: number } | { readonly bottom: number };
}

// Donde se pinta el popover. Se calcula UNA vez, al abrirlo, con la caja del chip de ese momento: medirlo
// en cada render lo dejaba un paso por detras del chip (la caja era la del render anterior) y, mientras
// esta abierto, cambiar de paso no debe moverlo aunque el chip cambie de ancho.
export function stepSliderPlacement(
  trigger: { readonly top: number; readonly bottom: number; readonly left: number },
  viewport: { readonly width: number; readonly height: number },
): StepSliderPlacement {
  const { widthPx, estimatedHeightPx, gapPx, viewportMarginPx } = STEP_SLIDER_POPOVER;
  const maxLeft = viewport.width - widthPx - viewportMarginPx;
  return {
    left: Math.max(viewportMarginPx, Math.min(trigger.left, maxLeft)),
    anchor: stepSliderAnchor(trigger, estimatedHeightPx, viewport.height, gapPx),
  };
}

// Fraccion del recorrido (0..1) en la que va el pulgar dibujado. Un valor fuera de los pasos (-1) o una
// escala de un solo paso lo dejan a la izquierda: no hay recorrido que repartir.
export function stepFraction(index: number, stepCount: number): number {
  if (index < 0 || stepCount <= 1) return 0;
  return Math.min(index, stepCount - 1) / (stepCount - 1);
}

import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { DISCLOSURE_VARIANTS } from '../motionPresets';
import { useWorkbenchStore } from '../workbenchStore';
import { useT } from '../../i18n/uiLanguage';
import { displayTitle } from '../conversationTitle';
import type { Translate } from '@shared/i18n/translator';
import { usePaneTabId, usePaneTranscriptStore } from '../paneContext';
import { useStickToBottom } from '../useStickToBottom';
import { activityStepLabel, activityTurns, runningStepId, runsText, type ActivityTurn } from '../chatVisibility';
import { formatElapsed } from '../thinkingStatus';
import { subagentStatusLabel } from '../engineBlocks';
import { Hint } from './TranscriptHint';
import { isTurnOpen, stepNumbers, toggledManual, type ManualTurnState } from '../activityTurnFolding';
import { Icon } from './Icon';
import { RotatingChevron } from './AnimatedIcon';
import { JumpToEndButton } from './JumpToEndButton';
import { ToolBody } from './ToolDetail';
import { SubagentTranscriptView } from './SubagentTranscriptView';
import type { Block } from '../types';
import { conversationIdOfTab } from '../conversationId';

// Panel «Actividad» (P-026 3.4, D21–D24): lo que el agente HACE, paso a paso y por turnos, mientras el
// chat se queda con lo que se dice. Sigue a la pestaña activa, como el resto de paneles globales. Lee
// `blocksByChat` (en vivo, con el texto del pensamiento; las `entries` del disco lo traen vacio).
//
// Lista de filas FIJAS y detalle debajo, como Logs: filas desplegables en una lista ya se solaparon una
// vez. Sin virtualizar. ponytail: DOM plano; react-window si una conversacion pasa de miles de pasos.
type SubagentBlock = Extract<Block, { kind: 'subagent' }>;

const EMPTY: readonly Block[] = [];

const LIVE_ICON_BOX_PX = 16;
// El paso en marcha lleva el acento de la app muy diluido, que sirve igual en tema claro y oscuro; el elegido, la selección.
const STEP_ROW_BASE = 'flex h-[28px] w-full items-center gap-[8px] px-[10px] text-left text-ui-lg';
const STEP_ROW_RUNNING = 'bg-mg-primary/13';
const STEP_ROW_SELECTED = 'relative bg-mg-sel text-mg-sel-ink before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-mg-sel-mark';
const STEP_ROW_IDLE = 'hover:bg-mg-hover';

function stepToneClass(running: boolean, selected: boolean): string {
  if (selected) return STEP_ROW_SELECTED;
  if (running) return STEP_ROW_RUNNING;
  return STEP_ROW_IDLE;
}
// Columna del número de paso: ancho para tres cifras tabulares (pasos 1–999 de un turno).
const STEP_NUMBER_BOX_PX = 22;

const NO_MANUAL: ManualTurnState = {};

// Qué turnos están desplegados: por defecto solo el último (el en curso) y lo que el usuario abra o cierre a mano, por
// pestaña y sin persistir. `lastKey` es el turno por defecto de la lista que se está pintando.
interface TurnFolding {
  readonly isOpen: (key: string, lastKey: string | null) => boolean;
  readonly toggle: (key: string, lastKey: string | null) => void;
}

function useTurnFolding(tabId: string): TurnFolding {
  const [manualByTab, setManualByTab] = useState<Readonly<Record<string, ManualTurnState>>>({});
  const manual = manualByTab[tabId] ?? NO_MANUAL;
  return {
    isOpen: (key, lastKey) => isTurnOpen(key, lastKey, manual),
    toggle: (key, lastKey) => setManualByTab((cur) => ({ ...cur, [tabId]: toggledManual(cur[tabId] ?? NO_MANUAL, key, lastKey) })),
  };
}

// Clave de los turnos de la rama descartada: no choca con los del hilo vivo, que tienen el mismo `turnIndex`.
const DISCARDED_KEY_PREFIX = 'discarded-';

function turnKeyOf(turn: ActivityTurn, prefix = ''): string {
  return `${prefix}${turn.turnIndex}`;
}

export function ActivityPanel(): React.JSX.Element {
  const t = useT();
  const tabId = usePaneTabId();
  const tab = useWorkbenchStore((s) => s.tabs.find((t) => t.id === tabId));
  const blocks = useWorkbenchStore((s) => s.blocksByChat[tabId] ?? EMPTY);
  const filter = useWorkbenchStore((s) => s.activitySubagentByChat[tabId] ?? null);
  const discarded = useWorkbenchStore((s) => s.discardedBranchByChat[tabId] ?? EMPTY);
  const status = useWorkbenchStore((s) => s.statusByChat[tabId] ?? 'idle');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const turnLive = status === 'streaming' || status === 'needs_permission';
  // #26: una conversación reabierta saca sus pasos de la transcripción: mientras se lee, o si falla, el
  // panel lo dice en vez de «sin actividad».
  const useTranscript = usePaneTranscriptStore();
  const transcriptFinal = useTranscript((s) => s.isFinal);
  const transcriptError = useTranscript((s) => s.errorMessage);
  // Acento de la cuenta de ESTA pestaña, como el chat (BlockChat): el turno activo y su paso en marcha lo llevan.
  const accent = useWorkbenchStore((s) => s.accounts.find((a) => a.id === tab?.accountId)?.accent.base ?? 'var(--color-mg-fill)');

  const subagent = useMemo(() => findSubagent(blocks, filter), [blocks, filter]);
  const turns = useMemo(() => activityTurns(filter === null ? blocks : blocksOfSubagent(blocks, filter)), [blocks, filter]);
  const discardedTurns = useMemo(() => (filter === null ? activityTurns(discarded) : []), [discarded, filter]);
  const activeTurn = turns.length > 0 ? turns[turns.length - 1] : undefined;
  const activeRunningId = activeTurn === undefined ? null : runningStepId(activeTurn, turnLive);
  const stepCount = turns.reduce((n, t) => n + t.steps.length, 0);
  // `resetKey` = la pestaña: al volver a una conversación el panel aterriza abajo aunque se hubiera subido en otra.
  const { ref, onScroll, away, jumpToEnd } = useStickToBottom([stepCount, turnLive, tabId, filter], tabId);

  const folding = useTurnFolding(tabId);
  const lastKey = activeTurn === undefined ? null : turnKeyOf(activeTurn);

  // Al cambiar de pestaña o de filtro, la fila de antes ya no esta en la lista.
  useEffect(() => setSelectedId(null), [tabId, filter]);

  if (tab === undefined) return <Hint text={t('chat.activity.noConversation')} />;
  const selected = selectedId === null ? undefined : (blocks.find((b) => b.id === selectedId) ?? discarded.find((b) => b.id === selectedId));
  return (
    <div data-panel="activity" className="relative flex h-full min-h-0 flex-col">
      <ActivityHeader tabId={tabId} title={displayTitle(tab.title, t)} subagent={subagent} />
      {/* El botón flota sobre la lista, no sobre el detalle de debajo: por eso el contenedor `relative` es este. */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div ref={ref} onScroll={onScroll} data-activity-scroller className="min-h-0 flex-1 overflow-auto py-[4px]">
          {stepCount === 0 && <Hint text={emptyActivityText(t, { turnLive, resumed: tab.resumeSessionId !== undefined, transcriptFinal, transcriptError })} />}
          {turns.map((turn) => (
            <TurnSection
              key={turn.turnIndex}
              turn={turn}
              selectedId={selectedId}
              onSelect={(id) => setSelectedId((cur) => (cur === id ? null : id))}
              live={turnLive && turn === activeTurn}
              runningId={turn === activeTurn ? activeRunningId : null}
              accent={accent}
              open={folding.isOpen(turnKeyOf(turn), lastKey)}
              onToggle={() => folding.toggle(turnKeyOf(turn), lastKey)}
            />
          ))}
          {discardedTurns.length > 0 && <DiscardedBranch turns={discardedTurns} selectedId={selectedId} onSelect={(id) => setSelectedId((cur) => (cur === id ? null : id))} accent={accent} folding={folding} />}
        </div>
        {away && <JumpToEndButton onClick={jumpToEnd} />}
      </div>
      {selected !== undefined && <StepDetail block={selected} onClose={() => setSelectedId(null)} />}
      {subagent !== null && <SubagentOverlay tabId={tabId} subagent={subagent} />}
    </div>
  );
}

// Lo que dice Actividad sin pasos que enseñar (#26): nunca «sin actividad» mientras carga o tras un error.
function emptyActivityText(
  t: Translate,
  state: {
  readonly turnLive: boolean;
  readonly resumed: boolean;
  readonly transcriptFinal: boolean;
  readonly transcriptError: string | null;
  },
): string {
  if (state.turnLive) return t('chat.activity.waitingFirstStep');
  if (state.resumed && state.transcriptError !== null) return t('chat.activity.loadError', { error: state.transcriptError });
  if (state.resumed && !state.transcriptFinal) return t('chat.activity.loading');
  return t('chat.activity.empty');
}

function findSubagent(blocks: readonly Block[], toolUseId: string | null): SubagentBlock | null {
  if (toolUseId === null) return null;
  return blocks.find((b): b is SubagentBlock => b.kind === 'subagent' && b.toolUseId === toolUseId) ?? null;
}

// Los pasos de UN subagente: su bloque y las herramientas que lanzo. Los `user` se conservan para cortar
// por turnos igual que la vista completa.
function blocksOfSubagent(blocks: readonly Block[], toolUseId: string): readonly Block[] {
  return blocks.filter(
    (b) => b.kind === 'user' || (b.kind === 'subagent' && b.toolUseId === toolUseId) || (b.kind === 'tool' && b.parentToolUseId === toolUseId),
  );
}

function ActivityHeader({ tabId, title, subagent }: { readonly tabId: string; readonly title: string; readonly subagent: SubagentBlock | null }): React.JSX.Element {
  const t = useT();
  const openActivity = useWorkbenchStore((s) => s.openActivity);
  return (
    <div className="flex shrink-0 items-center gap-[6px] border-b border-mg-border-subtle px-[10px] py-[6px] text-ui-sm">
      <span className="truncate text-mg-sec" data-activity-title>{title}</span>
      {subagent !== null && (
        <button
          onClick={() => openActivity(tabId, null)}
          data-activity-filter
          data-tip={t('chat.activity.showAllSteps')}
          className="ml-auto flex shrink-0 items-center gap-[4px] rounded-[4px] bg-mg-sel px-[5px] py-[1px] text-ui-2xs text-mg-sel-ink hover:bg-mg-hover"
        >
          <Icon name="toolAgent" size={12} /> {subagent.agentType ?? t('chat.activity.subagentFallback')} <Icon name="close" size={10} />
        </button>
      )}
    </div>
  );
}

function TurnSection({
  turn,
  selectedId,
  onSelect,
  live,
  runningId,
  accent,
  open,
  onToggle,
}: {
  readonly turn: ActivityTurn;
  readonly selectedId: string | null;
  readonly onSelect: (id: string) => void;
  // Es el turno que el agente esta ejecutando ahora; `runningId` el paso en marcha dentro de el.
  readonly live: boolean;
  readonly runningId: string | null;
  readonly accent: string;
  // Desplegado o plegado: la cabecera es el boton que lo alterna. Plegado no pinta sus filas.
  readonly open: boolean;
  readonly onToggle: () => void;
}): React.JSX.Element {
  const t = useT();
  const n = turn.steps.length;
  const numbers = useMemo(() => stepNumbers(turn.steps), [turn.steps]);
  return (
    <div data-activity-section>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className={`sticky top-0 z-10 flex h-[34px] w-full items-center gap-[5px] bg-mg-panel px-[10px] text-left text-ui-lg font-medium hover:bg-mg-hover ${live ? '' : 'text-mg-ter'}`}
        style={live ? { color: accent } : undefined}
        data-activity-turn
        data-activity-live={live ? 'true' : undefined}
      >
        <span aria-hidden="true" className="flex-none"><RotatingChevron open={open} size={10} /></span>
        <span className="min-w-0 truncate">
          {t('chat.activity.turnHeader', { turn: turn.turnIndex, count: n })}
          {turn.userPreview.length > 0 && <span className="ml-[6px] font-normal text-mg-muted">{turn.userPreview}</span>}
        </span>
      </button>
      <TurnSteps open={open}>
        {turn.steps.map((step, index) => (
          <StepRow key={step.id} block={step} number={numbers[index] ?? null} selected={step.id === selectedId} onSelect={onSelect} running={step.id === runningId} />
        ))}
      </TurnSteps>
    </div>
  );
}

// Las filas de un turno: plegar y desplegar anima el alto (DISCLOSURE_VARIANTS). `initial={false}`: montar la
// lista (cambiar de pestaña, abrir el panel) no anima, solo el gesto. Con movimiento reducido, sin animación:
// MotionConfig no recorta el alto ni la opacidad, así que se respeta aquí a mano.
function TurnSteps({ open, children }: { readonly open: boolean; readonly children: React.ReactNode }): React.JSX.Element | null {
  const reduced = useReducedMotion();
  if (reduced === true) return open ? <div data-activity-steps>{children}</div> : null;
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div key="steps" variants={DISCLOSURE_VARIANTS} initial="initial" animate="animate" exit="exit" className="overflow-hidden" data-activity-steps>
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// Punto 14 de P-043: lo que vino después del punto rebobinado. No se borra: va atenuado y bajo su etiqueta.
function DiscardedBranch({ turns, selectedId, onSelect, accent, folding }: { readonly turns: readonly ActivityTurn[]; readonly selectedId: string | null; readonly onSelect: (id: string) => void; readonly accent: string; readonly folding: TurnFolding }): React.JSX.Element {
  const t = useT();
  const count = turns.reduce((n, turn) => n + turn.steps.length, 0);
  const lastTurn = turns[turns.length - 1];
  const lastKey = lastTurn === undefined ? null : turnKeyOf(lastTurn, DISCARDED_KEY_PREFIX);
  return (
    <div data-activity-discarded="true" className="opacity-50">
      <div data-activity-discarded-label className="truncate border-t border-mg-border-subtle px-[10px] py-[3px] text-ui-2xs font-medium text-mg-ter">
        {t('chat.activity.discardedBranch', { count })}
      </div>
      {turns.map((turn) => {
        const key = turnKeyOf(turn, DISCARDED_KEY_PREFIX);
        return <TurnSection key={key} turn={turn} selectedId={selectedId} onSelect={onSelect} live={false} runningId={null} accent={accent} open={folding.isOpen(key, lastKey)} onToggle={() => folding.toggle(key, lastKey)} />;
      })}
    </div>
  );
}

function StepRow({
  block,
  number,
  selected,
  onSelect,
  running,
}: {
  readonly block: Block;
  // Posicion del paso dentro de su turno; null en lo que cuelga de un subagente (la columna se deja vacia).
  readonly number: number | null;
  readonly selected: boolean;
  readonly onSelect: (id: string) => void;
  readonly running: boolean;
}): React.JSX.Element {
  const label = activityStepLabel(block);
  return (
    <button
      onClick={() => onSelect(block.id)}
      data-activity-row={block.kind}
      data-activity-error={label.isError ? 'true' : undefined}
      data-activity-live={running ? 'true' : undefined}
      data-step-current={running ? 'true' : undefined}
      aria-pressed={selected}
      className={`${STEP_ROW_BASE} ${stepToneClass(running, selected)} ${label.nested ? 'pl-[24px]' : ''}`}
    >
      <span data-activity-step-number className="flex-none text-right font-mono text-ui-2xs tabular-nums text-mg-ter" style={{ width: STEP_NUMBER_BOX_PX }}>
        {number}
      </span>
      <span
        data-tool-glyph
        className={`inline-flex flex-none items-center justify-center text-mg-ter ${running ? 'mg-pulse' : ''}`}
        style={{ width: LIVE_ICON_BOX_PX, height: LIVE_ICON_BOX_PX }}
      >
        <Icon name={label.icon} />
      </span>
      <span className="flex-none font-medium text-mg-text">{label.name}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-ui-sm text-mg-body2" title={label.detail}>{label.detail}</span>
      <span className={`flex flex-none items-center gap-[3px] font-mono text-ui-2xs ${label.isError ? 'font-semibold text-mg-danger' : 'text-mg-ter'}`}>
        {label.isError && <Icon name="warning" size={10} />}
        {label.meta}
      </span>
    </button>
  );
}

function StepDetail({ block, onClose }: { readonly block: Block; readonly onClose: () => void }): React.JSX.Element {
  const t = useT();
  const label = activityStepLabel(block);
  return (
    <div className="flex min-h-0 shrink-0 basis-1/2 flex-col border-t border-mg-border bg-mg-code" data-activity-detail>
      <div className="flex shrink-0 items-center justify-between gap-[8px] border-b border-mg-border-subtle px-[10px] py-[5px] text-ui-xs text-mg-ter">
        <span className="truncate font-mono">
          {label.name} · {label.detail}
        </span>
        <button
          onClick={onClose}
          aria-label={t('chat.activity.closeStepDetail')}
          data-tip={t('chat.activity.closeDetail')}
          className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] text-mg-muted hover:text-mg-body"
        >
          <Icon name="close" size={10} />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-[8px] text-ui-md text-mg-sec">
        <StepDetailBody block={block} />
      </div>
    </div>
  );
}

function StepDetailBody({ block }: { readonly block: Block }): React.JSX.Element {
  const t = useT();
  switch (block.kind) {
    case 'tool':
      return (
        <div className="flex flex-col gap-[6px]">
          <pre className="whitespace-pre-wrap break-all font-mono text-ui-sm text-mg-body2">{block.command}</pre>
          <ToolBody block={block} />
        </div>
      );
    case 'thinking': {
      const text = runsText(block.runs);
      // Una conversacion reanudada trae el pensamiento vacio (el CLI lo persiste con texto "").
      return <div className="whitespace-pre-wrap leading-[1.55]">{text.length > 0 ? text : t('chat.activity.thoughtNotSaved')}</div>;
    }
    case 'permission':
      return <PlainFacts facts={[
            [t('chat.activity.factAsked'), `${block.prompt} ${block.target}`],
            [t('chat.activity.factSummary'), block.summary],
            [t('chat.activity.factAnswer'), activityStepLabel(block).meta],
          ]} />;
    case 'question':
      return <PlainFacts facts={block.questions.map((q) => [q.question, block.answers?.[q.question] ?? t('chat.activity.noAnswer')] as const)} />;
    case 'subagent':
      return <SubagentFacts block={block} />;
    default:
      return <span />;
  }
}

function PlainFacts({ facts }: { readonly facts: readonly (readonly [string, string])[] }): React.JSX.Element {
  return (
    <dl className="flex flex-col gap-[6px]">
      {facts
        .filter(([, value]) => value.length > 0)
        .map(([key, value]) => (
          <div key={key}>
            <dt className="text-ui-xs text-mg-ter">{key}</dt>
            <dd className="whitespace-pre-wrap text-mg-body2">{value}</dd>
          </div>
        ))}
    </dl>
  );
}

function SubagentFacts({ block }: { readonly block: SubagentBlock }): React.JSX.Element {
  const t = useT();
  const tabId = usePaneTabId();
  const openActivity = useWorkbenchStore((s) => s.openActivity);
  return (
    <div className="flex flex-col gap-[8px]">
      <PlainFacts
        facts={[
          [t('chat.activity.factType'), block.agentType ?? t('chat.activity.subagentFallback')],
          [t('chat.activity.factTask'), block.description ?? ''],
          [t('chat.activity.factStatus'), block.status === null ? t('chat.activity.statusRunning') : subagentStatusLabel(block.status, t)],
          [t('chat.activity.factDuration'), block.elapsedMs === null ? '' : formatElapsed(block.elapsedMs)],
        ]}
      />
      <button
        onClick={() => openActivity(tabId, block.toolUseId)}
        className="w-fit rounded-mg-ctl border border-mg-border-ctrl px-[9px] py-[3px] text-ui-sm text-mg-body2 hover:bg-mg-hover"
      >
        {t('chat.activity.showOnlyItsSteps')}
      </button>
    </div>
  );
}

// Filtrado a un subagente con su transcripcion ya localizable (`agentId`): un boton monta el overlay de
// siempre. El overlay es `absolute inset-0`, por eso el panel es `relative`.
function SubagentOverlay({ tabId, subagent }: { readonly tabId: string; readonly subagent: SubagentBlock }): React.JSX.Element | null {
  const t = useT();
  const [open, setOpen] = useState(false);
  const tab = useWorkbenchStore((s) => s.tabs.find((tb) => tb.id === tabId));
  const sessionId = useWorkbenchStore((s) => (tab === undefined ? undefined : conversationIdOfTab(tab, s.sessionIdByChat[tabId])));
  useEffect(() => setOpen(false), [subagent.toolUseId]);
  if (subagent.agentId === null || tab === undefined || sessionId === undefined) return null;
  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="shrink-0 border-t border-mg-border-subtle px-[10px] py-[5px] text-left text-ui-sm text-mg-body2 hover:bg-mg-hover"
      >
        {t('chat.activity.fullSubagentTranscript')}
      </button>
    );
  }
  return (
    <SubagentTranscriptView
      accountDir={tab.resolvedConfigDir ?? tab.accountId}
      cwd={tab.cwd}
      sessionId={sessionId}
      subagent={{
        toolUseId: subagent.toolUseId,
        entryIndex: -1,
        agentType: subagent.agentType,
        description: subagent.description,
        agentId: subagent.agentId,
        status: subagent.status,
      }}
      onClose={() => setOpen(false)}
    />
  );
}

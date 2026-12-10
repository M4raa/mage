import { useEffect, useState } from 'react';
import symbolUrl from '../../../../../resources/brand/symbol.svg';
import { useWorkbenchStore } from '../workbenchStore';
import { useDialogA11y } from '../a11y/useDialogA11y';
import { needsClaudeAccount, pathWasAdded, readyAgentNames, stepAfter, stepBefore, welcomeMode, welcomeSteps, type WelcomeMode, type WelcomeStep } from '../onboarding';
import { useT, useUiLanguageStore } from '../../i18n/uiLanguage';
import { settingsRoute } from './settings/settingsSections';
import { describeError } from '../describeError';
import { Icon } from './Icon';
import { AgentsStep } from './welcome/AgentsStep';
import { OptionsStep, PreparingStep, useInstallOptions } from './welcome/InstallSteps';
import { ActionBar, PRIMARY_BUTTON_CLASS, QUIET_BUTTON_CLASS, SECONDARY_BUTTON_CLASS, StepBody } from './welcome/welcomeLayout';
import type { MessageKey } from '@shared/i18n/messageKeys.generated';
import type { UiLanguage } from '@shared/i18n/language';

// La bienvenida de Mage: una capa opaca a ventana completa (la ventana principal pasa a 760 × 480 mientras se ve, ver
// docs/arquitectura/interfaz.md#bienvenida). Sustituye al asistente de primer arranque y es también la compuerta que
// exige una IA: sin ninguna no se llega al workbench, que sigue montado debajo.

const STEP_LABELS = {
  welcome: 'welcome.steps.welcome',
  options: 'welcome.steps.options',
  agents: 'welcome.steps.agents',
  preparing: 'welcome.steps.preparing',
  done: 'welcome.steps.done',
} as const satisfies Readonly<Record<WelcomeStep, MessageKey>>;

// Endónimos: cada idioma se nombra en su propia lengua, no se traducen.
const LANGUAGE_OPTIONS: readonly { readonly id: UiLanguage; readonly label: string }[] = [
  { id: 'es', label: 'Español' },
  { id: 'en', label: 'English' },
];

const DRAG: React.CSSProperties = { WebkitAppRegion: 'drag' } as React.CSSProperties;
const NO_DRAG: React.CSSProperties = { WebkitAppRegion: 'no-drag' } as React.CSSProperties;

// Siempre montado: decide si hay algo que enseñar y pone la ventana principal en modo bienvenida (o la saca).
export function WelcomeFlow(): React.JSX.Element | null {
  const mode = useWorkbenchStore((s) =>
    welcomeMode({ settings: s.settings, settingsLoaded: s.settingsLoaded, detection: s.agentDetection, isMainWindow: s.isMainWindow, settingsOpen: s.settingsOpen }),
  );
  const ready = useWorkbenchStore((s) => s.settingsLoaded && s.isMainWindow);
  const loadAgentDetection = useWorkbenchStore((s) => s.loadAgentDetection);

  useEffect(() => {
    void loadAgentDetection();
  }, [loadAgentDetection]);
  useWelcomeWindowMode(ready, mode !== 'hidden');

  // `key`: cada apertura (y cada cambio de modo) parte del primer paso.
  return mode === 'hidden' ? null : <WelcomeLayer key={mode} mode={mode} />;
}

// Hasta saber los ajustes y la ventana no se pide nada: main ya creó la principal en modo bienvenida si hacía falta.
function useWelcomeWindowMode(ready: boolean, showing: boolean): void {
  useEffect(() => {
    if (!ready) return;
    window.mage.setWelcomeWindowMode(showing).catch((err: unknown) => console.warn('No se pudo cambiar el modo bienvenida de la ventana:', describeError(err)));
  }, [ready, showing]);
}

function WelcomeLayer({ mode }: { readonly mode: Exclude<WelcomeMode, 'hidden'> }): React.JSX.Element {
  const steps = welcomeSteps(mode);
  const [step, setStep] = useState<WelcomeStep>(steps[0] ?? 'agents');
  const install = useInstallOptions(mode === 'full');
  // Sin Escape ni clic fuera: se sale por los botones. `useDialogA11y` da la trampa de foco y el foco inicial.
  const dialogRef = useDialogA11y({ onClose: () => undefined });
  const goTo = (target: WelcomeStep | null): void => {
    if (target !== null) setStep(target);
  };
  const position = (target: WelcomeStep): { current: number; total: number } => ({ current: steps.indexOf(target) + 1, total: steps.length });
  // Las tareas se fijan al entrar en «Preparando»: de ahí no se vuelve a «Opciones».
  const leaveAgents = (): void => {
    install.freezeTasks();
    goTo(stepAfter(steps, 'agents'));
  };

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-title"
      data-welcome={mode}
      data-welcome-step={step}
      className="fixed inset-0 z-[60] flex bg-mg-window font-sans text-mg-body"
    >
      <StepRail steps={steps} current={step} />
      <section className="flex min-w-0 flex-1 flex-col">
        {/* Franja arrastrable; a su derecha pinta el SO sus botones (`titleBarOverlay`). */}
        <div aria-hidden="true" className="h-[30px] flex-none" style={DRAG} />
        {step === 'welcome' && <IntroStep onNext={() => goTo(stepAfter(steps, 'welcome'))} />}
        {step === 'options' && (
          <OptionsStep
            position={position('options')}
            info={install.info}
            choices={install.choices}
            onToggle={install.toggle}
            onBack={() => goTo(stepBefore(steps, 'options'))}
            onNext={() => goTo(stepAfter(steps, 'options'))}
          />
        )}
        {step === 'agents' && <AgentsStep position={position('agents')} onBack={mode === 'full' ? () => goTo(stepBefore(steps, 'agents')) : null} onNext={leaveAgents} />}
        {step === 'preparing' && <PreparingStep position={position('preparing')} tasks={install.tasks} results={install.results} onResult={install.addResult} onNext={() => goTo(stepAfter(steps, 'preparing'))} />}
        {step === 'done' && <DoneStep pathAdded={pathWasAdded(install.results)} onBack={() => goTo(stepBefore(steps, 'done'))} />}
      </section>
    </div>
  );
}

function StepRail({ steps, current }: { readonly steps: readonly WelcomeStep[]; readonly current: WelcomeStep }): React.JSX.Element {
  const t = useT();
  const version = useWorkbenchStore((s) => s.appVersion);
  const currentIndex = steps.indexOf(current);
  return (
    <aside className="flex w-[208px] flex-none flex-col gap-[22px] border-r border-mg-border bg-mg-rail p-[26px_16px_18px]" style={DRAG}>
      <div className="flex items-center gap-[10px] px-[4px]">
        <MageGlyph size={30} />
        <div className="flex flex-col">
          <span className="text-ui-xl font-semibold text-mg-text">Mage</span>
          {version !== '' && <span className="font-mono text-ui-sm text-mg-ter">{version}</span>}
        </div>
      </div>
      {steps.length > 1 && (
        <ol className="flex flex-col gap-[2px]" aria-label={t('welcome.stepsLabel')}>
          {steps.map((candidate, index) => (
            <StepItem key={candidate} label={t(STEP_LABELS[candidate])} index={index} state={stepState(index, currentIndex)} />
          ))}
        </ol>
      )}
      {current === 'agents' && <p className="mt-auto px-[4px] text-ui-md leading-[1.5] text-mg-ter">{t('welcome.agents.sidebarNote')}</p>}
    </aside>
  );
}

type StepState = 'done' | 'current' | 'pending';

function stepState(index: number, currentIndex: number): StepState {
  if (index < currentIndex) return 'done';
  return index === currentIndex ? 'current' : 'pending';
}

const STEP_ITEM_CLASS: Readonly<Record<StepState, string>> = {
  done: 'text-mg-body2',
  current: 'bg-mg-hover font-semibold text-mg-text',
  pending: 'text-mg-ter',
};

const STEP_BADGE_CLASS: Readonly<Record<StepState, string>> = {
  done: 'border-mg-ok text-mg-ok',
  current: 'border-transparent bg-mg-primary text-mg-primary-ink',
  pending: 'border-mg-border-ctrl text-mg-ter',
};

function StepItem({ label, index, state }: { readonly label: string; readonly index: number; readonly state: StepState }): React.JSX.Element {
  return (
    <li aria-current={state === 'current' ? 'step' : undefined} className={`flex items-center gap-[10px] rounded-mg-ctl p-[7px_8px] text-ui-lg ${STEP_ITEM_CLASS[state]}`}>
      <span className={`flex size-[20px] flex-none items-center justify-center rounded-full border text-ui-sm ${STEP_BADGE_CLASS[state]}`}>
        {state === 'done' ? <Icon name="check" size={11} /> : index + 1}
      </span>
      {label}
    </li>
  );
}

// El sombrero de la marca (resources/brand/symbol.svg) como máscara: toma el color del tema.
function MageGlyph({ size }: { readonly size: number }): React.JSX.Element {
  const mask = `url("${symbolUrl}") center / contain no-repeat`;
  return <span aria-hidden="true" className="flex-none bg-mg-primary" style={{ width: size, height: size, mask, WebkitMask: mask }} />;
}

function IntroStep({ onNext }: { readonly onNext: () => void }): React.JSX.Element {
  const t = useT();
  const language = useUiLanguageStore((s) => s.resolved.language);
  const setUiLanguage = useWorkbenchStore((s) => s.setUiLanguage);
  return (
    <>
      <StepBody eyebrow={t('welcome.intro.eyebrow')} title={t('welcome.intro.title')}>
        <p className="text-ui-lg leading-[1.55] text-mg-body2">{t('welcome.intro.text')}</p>
        <div className="flex flex-col gap-[6px]">
          <span className="text-ui-sm font-semibold text-mg-ter">{t('welcome.intro.language')}</span>
          <div role="group" aria-label={t('welcome.intro.language')} className="flex self-start rounded-mg-ctl border border-mg-border-ctrl p-[2px]" style={NO_DRAG}>
            {LANGUAGE_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                lang={option.id}
                aria-pressed={language === option.id}
                data-welcome-language={option.id}
                onClick={() => setUiLanguage(option.id)}
                className={`rounded-[5px] px-[12px] py-[4px] text-ui-lg ${language === option.id ? 'bg-mg-hover font-semibold text-mg-text' : 'text-mg-ter hover:text-mg-body'}`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <ul className="flex flex-col gap-[8px] text-ui-lg leading-[1.5] text-mg-body2">
          <CheckItem text={t('welcome.intro.keepData')} />
          <CheckItem text={t('welcome.intro.needsAi')} />
        </ul>
      </StepBody>
      <ActionBar>
        <span className="text-ui-md text-mg-ter">{t('welcome.intro.license')}</span>
        <button type="button" data-welcome-action="next" onClick={onNext} className={`ml-auto ${PRIMARY_BUTTON_CLASS}`}>
          {t('welcome.start')}
        </button>
      </ActionBar>
    </>
  );
}

function CheckItem({ text }: { readonly text: string }): React.JSX.Element {
  return (
    <li className="flex gap-[10px]">
      <Icon name="check" size={13} className="mt-[3px] flex-none text-mg-ok" />
      <span>{text}</span>
    </li>
  );
}

function DoneStep({ pathAdded, onBack }: { readonly pathAdded: boolean; readonly onBack: () => void }): React.JSX.Element {
  const t = useT();
  const ready = useWorkbenchStore((s) => readyAgentNames(s.agentDetection, s.settings.customProviders).join(' · '));
  const setOnboardingCompleted = useWorkbenchStore((s) => s.setOnboardingCompleted);
  return (
    <>
      <StepBody title={t('welcome.done.title')}>
        <p className="text-ui-lg leading-[1.55] text-mg-body2">{t('welcome.done.text')}</p>
        <div className="flex flex-col gap-[6px] rounded-mg-card border border-mg-border-subtle bg-mg-block p-[10px_14px] text-ui-lg">
          <SummaryRow label={t('welcome.done.readyAis')} value={ready} data="ready-agents" />
          {pathAdded && <SummaryRow label={t('welcome.done.terminal')} value="mage chat" data="terminal" mono />}
        </div>
        <NoClaudeAccountNotice />
      </StepBody>
      <ActionBar>
        <button type="button" onClick={onBack} className={QUIET_BUTTON_CLASS}>
          {t('welcome.back')}
        </button>
        <span className="text-ui-md text-mg-ter">{t('welcome.done.moreAis', { route: settingsRoute(t, 'providers') })}</span>
        <button type="button" data-welcome-action="open" onClick={() => setOnboardingCompleted(true)} className={`ml-auto ${PRIMARY_BUTTON_CLASS}`}>
          {t('welcome.open')}
        </button>
      </ActionBar>
    </>
  );
}

function SummaryRow({ label, value, data, mono = false }: { readonly label: string; readonly value: string; readonly data: string; readonly mono?: boolean }): React.JSX.Element {
  return (
    <div className="flex items-baseline justify-between gap-[12px]">
      <span className="text-mg-ter">{label}</span>
      <span data-welcome-summary={data} className={`text-right text-mg-text ${mono ? 'font-mono' : ''}`}>
        {value}
      </span>
    </div>
  );
}

// Con Claude por defecto y sin ninguna cuenta suya con sesión, la primera conversación no arrancaría: se dice aquí y se
// lleva a Cuentas (eso cierra la bienvenida, que ya está en su último paso).
function NoClaudeAccountNotice(): React.JSX.Element | null {
  const t = useT();
  const missing = useWorkbenchStore((s) => needsClaudeAccount(s.settings.defaultProvider, s.accounts));
  const setOnboardingCompleted = useWorkbenchStore((s) => s.setOnboardingCompleted);
  const openSettings = useWorkbenchStore((s) => s.openSettings);
  if (!missing) return null;
  const goToAccounts = (): void => {
    setOnboardingCompleted(true);
    openSettings('accounts');
  };
  return (
    <div data-welcome-no-account="" role="alert" className="flex items-center gap-[10px] rounded-mg-card border border-mg-warn-border bg-mg-warn-bg p-[8px_12px] text-ui-lg leading-[1.45] text-mg-warn-text">
      <Icon name="warning" size={13} className="flex-none" />
      <span className="flex-1">{t('welcome.done.noAccount', { route: settingsRoute(t, 'accounts') })}</span>
      <button type="button" data-welcome-action="accounts" onClick={goToAccounts} className={SECONDARY_BUTTON_CLASS}>
        {t('welcome.done.goToAccounts')}
      </button>
    </div>
  );
}

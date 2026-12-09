import { describe, expect, it } from 'vitest';
import { shouldFocusPromptOnClick, type PromptFocusClick } from './promptFocus';

// Un elemento falso: `closest` devuelve algo si el selector que se le pasa menciona alguna de sus marcas.
function fakeTarget(marks: readonly string[]) {
  return { closest: (selector: string) => (marks.some((mark) => selector.includes(mark)) ? {} : null) };
}

type Attributes = Readonly<Record<string, string>>;

// Solo selectores de atributo (`[a]`, `[a="v"]`) con `:not(...)`: basta para las cláusulas de tabindex del selector.
function matchesAttribute(attributes: Attributes, selector: string): boolean {
  const match = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(selector);
  if (match === null) return false;
  const value = attributes[match[1] ?? ''];
  return value !== undefined && (match[2] === undefined || value === match[2]);
}

function matchesClause(attributes: Attributes, clause: string): boolean {
  const positive = clause.split(':not(')[0] ?? '';
  const negatives = [...clause.matchAll(/:not\((\[[^\]]+\])\)/g)].map((m) => m[1] ?? '');
  return matchesAttribute(attributes, positive) && !negatives.some((negative) => matchesAttribute(attributes, negative));
}

// Un elemento y sus antecesores, de dentro afuera, descritos por sus atributos.
function fakeElementIn(chain: readonly Attributes[]) {
  return { closest: (selector: string) => (chain.some((attributes) => selector.split(', ').some((clause) => matchesClause(attributes, clause))) ? {} : null) };
}

const CHAT_SCROLLER: Attributes = { tabindex: '0', 'data-chat-scroller': 'true' };

function click(overrides: Partial<PromptFocusClick> = {}): PromptFocusClick {
  const target = overrides.target ?? fakeTarget([]);
  return {
    button: 0,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    target,
    currentTarget: { contains: () => true },
    selectionCollapsed: true,
    ...overrides,
  };
}

describe('shouldFocusPromptOnClick', () => {
  it('shouldFocusPromptOnClick_clicSimpleEnHueco_enfoca', () => {
    expect(shouldFocusPromptOnClick(click())).toBe(true);
  });

  it('shouldFocusPromptOnClick_botonSecundario_noEnfoca', () => {
    expect(shouldFocusPromptOnClick(click({ button: 2 }))).toBe(false);
    expect(shouldFocusPromptOnClick(click({ button: 1 }))).toBe(false);
  });

  it('shouldFocusPromptOnClick_conModificador_noEnfoca', () => {
    expect(shouldFocusPromptOnClick(click({ ctrlKey: true }))).toBe(false);
    expect(shouldFocusPromptOnClick(click({ shiftKey: true }))).toBe(false);
    expect(shouldFocusPromptOnClick(click({ altKey: true }))).toBe(false);
    expect(shouldFocusPromptOnClick(click({ metaKey: true }))).toBe(false);
  });

  it('shouldFocusPromptOnClick_seleccionNoColapsada_noEnfoca', () => {
    expect(shouldFocusPromptOnClick(click({ selectionCollapsed: false }))).toBe(false);
  });

  it('shouldFocusPromptOnClick_sobreBotonOEnlace_noEnfoca', () => {
    expect(shouldFocusPromptOnClick(click({ target: fakeTarget(['button']) }))).toBe(false);
    expect(shouldFocusPromptOnClick(click({ target: fakeTarget(['[role="menuitem"]']) }))).toBe(false);
  });

  it('shouldFocusPromptOnClick_dentroDelEditor_noEnfoca', () => {
    expect(shouldFocusPromptOnClick(click({ target: fakeTarget(['.cm-editor']) }))).toBe(false);
  });

  it('shouldFocusPromptOnClick_clicEnTextoDentroDelScrollerDelHilo_devuelveTrue', () => {
    // Arrange
    const target = fakeElementIn([{}, CHAT_SCROLLER]);
    // Act
    const focus = shouldFocusPromptOnClick(click({ target }));
    // Assert
    expect(focus).toBe(true);
  });

  it('shouldFocusPromptOnClick_clicEnUnElementoConTabindexDentroDelHilo_devuelveFalse', () => {
    // Arrange
    const target = fakeElementIn([{ tabindex: '0' }, CHAT_SCROLLER]);
    // Act
    const focus = shouldFocusPromptOnClick(click({ target }));
    // Assert
    expect(focus).toBe(false);
  });

  it('shouldFocusPromptOnClick_desdeUnPortal_noEnfoca', () => {
    expect(shouldFocusPromptOnClick(click({ currentTarget: { contains: () => false } }))).toBe(false);
  });
});

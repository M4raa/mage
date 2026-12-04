import { describe, expect, it } from 'vitest';
import { NO_FILTERS } from './artifactsLibraryModel';
import { DEFAULT_VIEW_STATES, viewStateOf, withViewState, withoutViewState, type ViewStateMap } from './viewState';

describe('viewStateOf', () => {
  it('viewStateOf_noStoredState_returnsDefault', () => {
    // Arrange
    const map: ViewStateMap = {};

    // Act
    const state = viewStateOf(map, 'mage:consumo');

    // Assert
    expect(state).toEqual({ accountId: null, periodDays: 30 });
  });

  it('viewStateOf_storedState_returnsIt', () => {
    // Arrange
    const map: ViewStateMap = { 'mage:tareas': { tab: 'desktop', query: 'informe' } };

    // Act
    const state = viewStateOf(map, 'mage:tareas');

    // Assert
    expect(state).toEqual({ tab: 'desktop', query: 'informe' });
  });
});

describe('withViewState', () => {
  it('withViewState_partialPatch_keepsTheRestOfThatView', () => {
    // Arrange
    const map: ViewStateMap = { 'mage:consumo': { accountId: 'a1', periodDays: 7 } };

    // Act
    const next = withViewState(map, 'mage:consumo', { periodDays: 30 });

    // Assert
    expect(next['mage:consumo']).toEqual({ accountId: 'a1', periodDays: 30 });
  });

  it('withViewState_firstPatch_startsFromDefault', () => {
    // Arrange
    const map: ViewStateMap = {};

    // Act
    const next = withViewState(map, 'mage:tareas', { query: 'x' });

    // Assert
    expect(next['mage:tareas']).toEqual({ ...DEFAULT_VIEW_STATES['mage:tareas'], query: 'x' });
  });

  it('withViewState_otherView_isNotTouched', () => {
    // Arrange
    const map: ViewStateMap = { 'mage:artifacts': { filters: { ...NO_FILTERS, rel: 'mine' } } };

    // Act
    const next = withViewState(map, 'mage:tareas', { query: 'x' });

    // Assert
    expect(next['mage:artifacts']).toEqual({ filters: { ...NO_FILTERS, rel: 'mine' } });
  });

  it('withViewState_always_doesNotMutateTheInput', () => {
    // Arrange
    const map: ViewStateMap = {};

    // Act
    withViewState(map, 'mage:tareas', { query: 'x' });

    // Assert
    expect(map).toEqual({});
  });
});

describe('withoutViewState', () => {
  it('withoutViewState_storedView_forgetsIt', () => {
    // Arrange
    const map: ViewStateMap = { 'mage:tareas': { tab: 'mine', query: 'x' }, 'mage:consumo': { accountId: null, periodDays: 7 } };

    // Act
    const next = withoutViewState(map, 'mage:tareas');

    // Assert
    expect(next).toEqual({ 'mage:consumo': { accountId: null, periodDays: 7 } });
  });

  it('withoutViewState_viewWithoutState_returnsTheSameMap', () => {
    // Arrange
    const map: ViewStateMap = { 'mage:consumo': { accountId: null, periodDays: 7 } };

    // Act
    const next = withoutViewState(map, 'mage:artifacts');

    // Assert
    expect(next).toBe(map);
  });

  it('withoutViewState_chatTabId_returnsTheSameMap', () => {
    // Arrange
    const map: ViewStateMap = {};

    // Act
    const next = withoutViewState(map, 'chat-1');

    // Assert
    expect(next).toBe(map);
  });
});

import { describe, expect, it } from 'vitest';
import { shouldCloseWindowAfterMove } from './windowAfterMove';

describe('shouldCloseWindowAfterMove', () => {
  it('shouldCloseWindowAfterMove_secundariaVacia_true', () => {
    expect(shouldCloseWindowAfterMove({ remainingTabs: 0, isMainWindow: false })).toBe(true);
  });

  it('shouldCloseWindowAfterMove_secundariaConPestanas_false', () => {
    expect(shouldCloseWindowAfterMove({ remainingTabs: 1, isMainWindow: false })).toBe(false);
  });

  it('shouldCloseWindowAfterMove_principalVacia_false', () => {
    expect(shouldCloseWindowAfterMove({ remainingTabs: 0, isMainWindow: true })).toBe(false);
  });

  it('shouldCloseWindowAfterMove_principalConPestanas_false', () => {
    expect(shouldCloseWindowAfterMove({ remainingTabs: 2, isMainWindow: true })).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { clearUnseenTurn, markTurnEnded } from './unseenTurn';

describe('markTurnEnded', () => {
  it('markTurnEnded_hiddenTab_marksIt', () => {
    // Arrange
    const map = {};

    // Act
    const next = markTurnEnded(map, 'b', ['a']);

    // Assert
    expect(next).toEqual({ b: true });
    expect(map).toEqual({});
  });

  it('markTurnEnded_visibleTab_returnsSameMap', () => {
    const map = { c: true } as const;

    expect(markTurnEnded(map, 'a', ['a', 'b'])).toBe(map);
  });

  it('markTurnEnded_alreadyMarked_returnsSameMap', () => {
    const map = { b: true } as const;

    expect(markTurnEnded(map, 'b', [])).toBe(map);
  });
});

describe('clearUnseenTurn', () => {
  it('clearUnseenTurn_absent_returnsSameMap', () => {
    const map = { b: true } as const;

    expect(clearUnseenTurn(map, 'x')).toBe(map);
  });

  it('clearUnseenTurn_marked_removesIt', () => {
    const map = { a: true, b: true } as const;

    const next = clearUnseenTurn(map, 'a');

    expect(next).toEqual({ b: true });
    expect(map).toEqual({ a: true, b: true });
  });
});

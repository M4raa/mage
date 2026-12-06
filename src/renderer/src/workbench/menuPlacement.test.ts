import { describe, expect, it } from 'vitest';
import { MENU_VIEWPORT_MARGIN_PX, pointMenuPlacement } from './menuPlacement';

const VIEWPORT = { width: 1200, height: 700 };
const MENU = { width: 200, height: 300 };
const M = MENU_VIEWPORT_MARGIN_PX;

describe('pointMenuPlacement', () => {
  it('pointMenuPlacement_caseBelow_opensDownFromThePoint', () => {
    // Arrange / Act
    const placement = pointMenuPlacement({ x: 100, y: 50 }, MENU, VIEWPORT);

    // Assert
    expect(placement).toEqual({ left: 100, top: 50, maxHeight: VIEWPORT.height - 2 * M, direction: 'down' });
  });

  it('pointMenuPlacement_noRoomBelow_opensUpEndingAtThePoint', () => {
    const placement = pointMenuPlacement({ x: 100, y: 680 }, MENU, VIEWPORT);

    expect(placement.top).toBe(680 - MENU.height);
    expect(placement.direction).toBe('up');
  });

  it('pointMenuPlacement_noRoomAboveNorBelow_staysInsideTheBottomMargin', () => {
    const placement = pointMenuPlacement({ x: 100, y: 200 }, { width: 200, height: 600 }, VIEWPORT);

    expect(placement.top).toBe(VIEWPORT.height - M - 600);
    expect(placement.top + 600).toBeLessThanOrEqual(VIEWPORT.height - M);
    expect(placement.top).toBeGreaterThanOrEqual(M);
  });

  it('pointMenuPlacement_tallerThanTheWindow_capsTheHeightAndScrolls', () => {
    const placement = pointMenuPlacement({ x: 100, y: 690 }, { width: 200, height: 2000 }, VIEWPORT);

    expect(placement.maxHeight).toBe(VIEWPORT.height - 2 * M);
    expect(placement.top).toBe(M);
  });

  it('pointMenuPlacement_pastTheRightEdge_shiftsLeftInsideTheMargin', () => {
    const placement = pointMenuPlacement({ x: 1150, y: 50 }, MENU, VIEWPORT);

    expect(placement.left).toBe(VIEWPORT.width - M - MENU.width);
  });

  it('pointMenuPlacement_widerThanTheWindow_pinsToTheLeftMargin', () => {
    const placement = pointMenuPlacement({ x: 10, y: 50 }, { width: 1500, height: 100 }, VIEWPORT);

    expect(placement.left).toBe(M);
  });

  it('pointMenuPlacement_unmeasuredMenu_opensAtThePoint', () => {
    const placement = pointMenuPlacement({ x: 30, y: 40 }, { width: 0, height: 0 }, VIEWPORT);

    expect(placement).toMatchObject({ left: 30, top: 40, direction: 'down' });
  });

  it('pointMenuPlacement_nonFiniteInput_throwsWithTheValue', () => {
    expect(() => pointMenuPlacement({ x: Number.NaN, y: 0 }, MENU, VIEWPORT)).toThrow(/NaN/);
    expect(() => pointMenuPlacement({ x: 0, y: 0 }, MENU, { width: 1200, height: -1 })).toThrow(/-1/);
  });

  it('pointMenuPlacement_preferUpWithRoomAbove_opensUpEvenIfItFitsBelow', () => {
    const placement = pointMenuPlacement({ x: 100, y: 350 }, { width: 200, height: 100 }, VIEWPORT, 'up');

    expect(placement).toMatchObject({ top: 250, direction: 'up' });
  });

  it('pointMenuPlacement_preferUpWithoutRoomAbove_opensDown', () => {
    const placement = pointMenuPlacement({ x: 100, y: 50 }, MENU, VIEWPORT, 'up');

    expect(placement).toMatchObject({ top: 50, direction: 'down' });
  });
});

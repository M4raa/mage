import { describe, expect, it } from 'vitest';
import { isGitPanelMounted, markGitPanelMounted } from './gitPanelPresence';

describe('gitPanelPresence', () => {
  it('isGitPanelMounted_withoutPanel_false', () => {
    expect(isGitPanelMounted('/sin-panel')).toBe(false);
  });

  it('markGitPanelMounted_mountedThenUnmounted_trueThenFalse', () => {
    const unmount = markGitPanelMounted('/r1');

    expect(isGitPanelMounted('/r1')).toBe(true);
    expect(isGitPanelMounted('/otra')).toBe(false);
    unmount();
    expect(isGitPanelMounted('/r1')).toBe(false);
  });

  it('markGitPanelMounted_twoPanelsSameFolder_stillMountedUntilBothLeave', () => {
    const first = markGitPanelMounted('/r2');
    const second = markGitPanelMounted('/r2');

    first();
    expect(isGitPanelMounted('/r2')).toBe(true);
    second();
    expect(isGitPanelMounted('/r2')).toBe(false);
  });

  it('markGitPanelMounted_unmountCalledTwice_doesNotUnderflow', () => {
    const first = markGitPanelMounted('/r3');
    const second = markGitPanelMounted('/r3');

    first();
    first();
    expect(isGitPanelMounted('/r3')).toBe(true);
    second();
    expect(isGitPanelMounted('/r3')).toBe(false);
  });
});

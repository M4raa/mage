import { describe, expect, it } from 'vitest';
import type { PersistedTab } from '@shared/state';
import { CLOSED_TABS_LIMIT, popClosedTab, pushClosedTab, summaryOfClosedTab, type ClosedTabEntry } from './closedTabsStack';

function entry(n: number): ClosedTabEntry {
  const persisted = { id: `tab${n}`, accountId: 'acc', accountAlias: 'a', cwd: 'C:\\p', model: 'sonnet', provider: 'claude', title: `T${n}`, sessionId: `s${n}` } as PersistedTab;
  return { persisted, conversationId: `s${n}` };
}

describe('closedTabsStack', () => {
  it('pushClosedTab_porEncimaDe20_descartaLaMasAntigua', () => {
    const stack = Array.from({ length: CLOSED_TABS_LIMIT + 1 }, (_, i) => i).reduce<readonly ClosedTabEntry[]>((acc, i) => pushClosedTab(acc, entry(i)), []);

    expect(stack).toHaveLength(CLOSED_TABS_LIMIT);
    expect(stack[0]?.conversationId).toBe('s1');
    expect(stack[CLOSED_TABS_LIMIT - 1]?.conversationId).toBe(`s${CLOSED_TABS_LIMIT}`);
  });

  it('popClosedTab_vacia_null', () => {
    expect(popClosedTab([])).toBeNull();
  });

  it('popClosedTab_devuelveLaUltima', () => {
    const stack = pushClosedTab(pushClosedTab([], entry(1)), entry(2));

    const popped = popClosedTab(stack);

    expect(popped?.entry.conversationId).toBe('s2');
    expect(popped?.rest).toEqual([entry(1)]);
    expect(stack).toHaveLength(2); // inmutable
  });
});

describe('summaryOfClosedTab', () => {
  it('summaryOfClosedTab_pestanaDeClaude_filaConLoDeLaPestana', () => {
    const closed = { ...entry(1), persisted: { ...entry(1).persisted, resolvedConfigDir: 'C:\\cfg' } as PersistedTab };

    expect(summaryOfClosedTab(closed, 42)).toEqual({
      sessionId: 's1', configDir: 'C:\\cfg', cwd: 'C:\\p', title: 'T1', updatedAtMs: 42, sizeBytes: 0, isScheduled: false, providerId: 'claude',
    });
  });

  it('summaryOfClosedTab_sinConfigDirResuelto_usaLaCuenta', () => {
    expect(summaryOfClosedTab(entry(1), 1).configDir).toBe('acc');
  });

  it('summaryOfClosedTab_proveedorDelUsuario_sinProviderId', () => {
    const custom = { ...entry(1), persisted: { ...entry(1).persisted, provider: 'ollama-local' } as PersistedTab };

    expect(summaryOfClosedTab(custom, 1)).not.toHaveProperty('providerId');
  });
});

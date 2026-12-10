import { describe, expect, it } from 'vitest';
import { installTasksFor, parseInstallTask } from './installOptions';

describe('installTasksFor', () => {
  it('installTasksFor_escritorioMarcado_sinTarea', () => {
    const tasks = installTasksFor([
      { id: 'path', checked: true },
      { id: 'desktopShortcut', checked: true },
      { id: 'openAtLogin', checked: false },
    ]);
    expect(tasks).toEqual([
      { id: 'path', enable: true },
      { id: 'openAtLogin', enable: false },
    ]);
  });

  it('installTasksFor_escritorioDesmarcado_tareaDeBorrar', () => {
    expect(installTasksFor([{ id: 'desktopShortcut', checked: false }])).toEqual([{ id: 'desktopShortcut', enable: false }]);
  });

  it('installTasksFor_vacia_ninguna', () => {
    expect(installTasksFor([])).toEqual([]);
  });
});

describe('parseInstallTask', () => {
  it('parseInstallTask_valida_laDevuelve', () => {
    expect(parseInstallTask({ id: 'openAtLogin', enable: true })).toEqual({ id: 'openAtLogin', enable: true });
  });

  it.each([null, 'path', { id: 'otra', enable: true }, { id: 'path', enable: 'si' }, { id: 'path' }])('parseInstallTask_invalida_lanzaConElValor %j', (raw) => {
    expect(() => parseInstallTask(raw)).toThrow(`Tarea de instalación no válida: ${JSON.stringify(raw)}`);
  });
});

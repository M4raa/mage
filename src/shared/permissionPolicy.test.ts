import { describe, expect, it } from 'vitest';
import { automaticAnswer, touchesPrTurnCommand } from './permissionPolicy';

describe('touchesPrTurnCommand', () => {
  it.each(['git push origin main', 'npm test && git commit -m x', 'git -C repo push', 'gh pr create --fill', 'echo git push'])(
    'touchesPrTurnCommand_%s_true',
    (command) => {
      expect(touchesPrTurnCommand(command)).toBe(true);
    },
  );

  it.each(['git status', 'mkdir a', 'gh pr view 3', ''])('touchesPrTurnCommand_%s_false', (command) => {
    expect(touchesPrTurnCommand(command)).toBe(false);
  });
});

// Orden fijo (H1 de la devolución 14): fuera del proyecto > regla > preguntar.
describe('automaticAnswer', () => {
  const bash = (command: string, outsideProject?: boolean) => ({ toolName: 'Bash', input: { command }, ...(outsideProject === undefined ? {} : { outsideProject }) });

  it('automaticAnswer_reglaBash_permite', () => {
    expect(automaticAnswer({ alwaysAllowTools: ['Bash'], request: bash('git push origin rama') })).toEqual({ behavior: 'allow' });
  });

  it('automaticAnswer_reglaFueraDelProyecto_pregunta', () => {
    expect(automaticAnswer({ alwaysAllowTools: ['Bash'], request: bash('ls', true) })).toBeNull();
  });

  it('automaticAnswer_preguntaConRegla_pregunta', () => {
    const question = { toolName: 'AskUserQuestion', input: { questions: [{ question: '¿Cuál?', header: 'h', options: [{ label: 'a', description: '' }, { label: 'b', description: '' }], multiSelect: false }] } };
    expect(automaticAnswer({ alwaysAllowTools: ['AskUserQuestion'], request: question })).toBeNull();
  });

  it('automaticAnswer_sinRegla_pregunta', () => {
    expect(automaticAnswer({ alwaysAllowTools: [], request: bash('git push --force') })).toBeNull();
  });
});

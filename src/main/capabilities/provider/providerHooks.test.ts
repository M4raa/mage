import { describe, expect, it } from 'vitest';
import { parseHooksFile } from './providerHooks';

// Forma MEDIDA (agy 1.5.24, 2026-12-05): el `hooks.json` que agy escribe al convertir los hooks de un plugin, agrupado por
// plugin. La forma de un `hooks.json` del usuario no se midió (la escribe el `/hooks` interactivo de agy): se lee con la
// misma tolerancia, por eventos y con la envoltura `hooks` que usa Claude.
const AGY_PLUGIN_HOOKS = `{
  "vg-completo": {
    "PreToolUse": [
      { "matcher": "run_command", "hooks": [ { "type": "command", "command": "echo hola", "timeout": 60 } ] }
    ]
  }
}`;

describe('parseHooksFile', () => {
  it('parseHooksFile_formaAgrupadaPorPlugin_devuelveElHookConSuGrupo', () => {
    const result = parseHooksFile(AGY_PLUGIN_HOOKS);

    expect(result).toEqual({
      hooks: [{ event: 'PreToolUse', matcher: 'run_command', command: 'echo hola', timeoutSec: 60, group: 'vg-completo' }],
      unrecognized: 0,
    });
  });

  it('parseHooksFile_formaPorEventos_devuelveLosHooksSinGrupo', () => {
    const result = parseHooksFile('{"Stop":[{"hooks":[{"type":"command","command":"npm test"}]}]}');

    expect(result.hooks).toEqual([{ event: 'Stop', matcher: null, command: 'npm test', timeoutSec: null, group: null }]);
    expect(result.unrecognized).toBe(0);
  });

  it('parseHooksFile_envolturaHooks_seDesenvuelve', () => {
    const result = parseHooksFile('{"hooks":{"SessionStart":[{"matcher":"startup","hooks":[{"type":"command","command":"./arranca.sh","timeout":5}]}]}}');

    expect(result.hooks).toEqual([{ event: 'SessionStart', matcher: 'startup', command: './arranca.sh', timeoutSec: 5, group: null }]);
  });

  it('parseHooksFile_variosHooksYGrupos_conservaElOrden', () => {
    const raw = JSON.stringify({
      PreToolUse: [{ matcher: 'a', hooks: [{ type: 'command', command: 'uno' }, { type: 'command', command: 'dos' }] }],
      Stop: [{ hooks: [{ type: 'command', command: 'tres' }] }],
    });

    expect(parseHooksFile(raw).hooks.map((hook) => hook.command)).toEqual(['uno', 'dos', 'tres']);
  });

  it('parseHooksFile_hookQueNoEsDeComando_secuentaComoNoReconocidoYNoSeTira', () => {
    const raw = '{"Stop":[{"hooks":[{"type":"prompt","prompt":"revisa"},{"type":"command","command":"ok"}]}]}';

    const result = parseHooksFile(raw);

    expect(result.hooks.map((hook) => hook.command)).toEqual(['ok']);
    expect(result.unrecognized).toBe(1);
  });

  it('parseHooksFile_valorQueNoEsUnaListaDeGrupos_secuentaComoNoReconocido', () => {
    const result = parseHooksFile('{"Stop":"nada","PreToolUse":[{"hooks":[{"type":"command","command":"x"}]}]}');

    expect(result.hooks).toHaveLength(1);
    expect(result.unrecognized).toBe(1);
  });

  it('parseHooksFile_objetoVacio_noTieneHooks', () => {
    expect(parseHooksFile('{}')).toEqual({ hooks: [], unrecognized: 0 });
  });

  it.each([['no es json'], ['[]'], ['3'], ['null'], ['']])('parseHooksFile_noEsUnObjetoJson_%j_lanzaConLoRecibido', (raw) => {
    expect(() => parseHooksFile(raw)).toThrow();
  });

  it('parseHooksFile_timeoutRaro_seIgnoraYNoRompeElHook', () => {
    const result = parseHooksFile('{"Stop":[{"hooks":[{"type":"command","command":"x","timeout":"mucho"}]}]}');

    expect(result.hooks[0]?.timeoutSec).toBeNull();
  });
});

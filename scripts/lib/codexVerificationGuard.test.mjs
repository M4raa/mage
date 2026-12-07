import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { rpcSession, runGoesOutside } from '../../spike/codex-verification.mjs';

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stdout.setEncoding = vi.fn();
  child.stderr = { resume: vi.fn() };
  child.stdin = Object.assign(new EventEmitter(), { write: vi.fn() });
  child.kill = vi.fn(() => child.emit('close'));
  return child;
}

function offlineDeps(child) {
  const spawn = vi.fn(() => child);
  const guard = { env: (env) => ({ ...env, GUARDED: '1' }), watch: vi.fn(), unwatch: vi.fn() };
  return { spawn, guard, deps: { spawn, scrubAgentEnv: () => ({}), baseEnv: {}, offline: { guard, sinkUrl: 'http://127.0.0.1:5/v1' } } };
}

describe('runGoesOutside', () => {
  it.each(['--login', '--real', '--apps', '--apps-refetch', '--key'])('runGoesOutside_%s_saleAInternetAPropósito', (flag) => {
    expect(runGoesOutside(['node', 'spike.mjs', '--verify', flag])).toBe(true);
  });

  it.each([[[]], [['--offline']], [['--mcp']], [['--catalog']], [['--elicitation']], [['--contract']]])('runGoesOutside_%j_quedaBajoLaGuarda', (flags) => {
    expect(runGoesOutside(['node', 'spike.mjs', ...flags])).toBe(false);
  });
});

describe('rpcSession con guarda de red', () => {
  it('rpcSession_conOffline_lanzaConProxyUrlLocalYPluginsApagadosYVigilaAlHijo', () => {
    const child = fakeChild();
    const { spawn, guard, deps } = offlineDeps(child);

    rpcSession({ bin: 'fake', home: 'fake-home', workspace: 'fake', args: ['-c', 'model_provider="x"'], deps });

    const [, args, options] = spawn.mock.calls[0];
    expect(args.slice(0, 3)).toEqual(['app-server', '-c', 'model_provider="x"']);
    expect(args).toContain('openai_base_url="http://127.0.0.1:5/v1"');
    expect(args).toContain('features.plugins=false');
    expect(options.env.GUARDED).toBe('1');
    expect(options.env.CODEX_HOME).toBe('fake-home');
    expect(guard.watch).toHaveBeenCalledWith(child);
  });

  it('rpcSession_conOffline_alCerrarDejaDeVigilarAlHijo', async () => {
    const child = fakeChild();
    const { guard, deps } = offlineDeps(child);
    const session = rpcSession({ bin: 'fake', home: 'fake', workspace: 'fake', deps });

    await session.close();

    expect(guard.unwatch).toHaveBeenCalledWith(child);
  });

  it('rpcSession_sinOffline_lanzaSoloAppServerSinGuarda', () => {
    const child = fakeChild();
    const spawn = vi.fn(() => child);

    rpcSession({ bin: 'fake', home: 'fake-home', workspace: 'fake', deps: { spawn, scrubAgentEnv: () => ({}), baseEnv: {} } });

    const [, args, options] = spawn.mock.calls[0];
    expect(args).toEqual(['app-server']);
    expect(options.env.GUARDED).toBeUndefined();
  });
});

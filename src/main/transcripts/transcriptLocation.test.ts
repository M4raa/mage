import { describe, expect, it } from 'vitest';
import { transcriptLocation, type TranscriptLocationDeps } from './transcriptLocation';

const OWN = '/home/u/.claude/projects/c--w/s1.jsonl';
const RUNTIME = '/data/runtime/projects/c--w/s1.jsonl';

function deps(existing: readonly string[], over: Partial<TranscriptLocationDeps> = {}): TranscriptLocationDeps {
  return {
    exists: (path) => existing.includes(path),
    claudeTranscriptPaths: () => [OWN, RUNTIME],
    isAllowedTranscriptPath: () => true,
    codexHomeOf: () => '/home/u/.codex',
    findCodexRollout: () => null,
    agyProfileOf: () => '/home/u/agy',
    findAgyDb: () => null,
    ...over,
  };
}

const CLAUDE = { accountDir: '/home/u/.claude', cwd: 'C:\\w', sessionId: 's1' };

describe('transcriptLocation', () => {
  it('transcriptLocation_claudeConFichero_devuelveSuRuta', () => {
    // Arrange
    const d = deps([OWN, RUNTIME]);
    // Act
    const location = transcriptLocation(CLAUDE, d);
    // Assert
    expect(location).toBe(OWN);
  });

  it('transcriptLocation_claudeSinFichero_devuelveNull', () => {
    expect(transcriptLocation(CLAUDE, deps([]))).toBeNull();
  });

  it('transcriptLocation_runtimeSoloEnUserData_devuelveLaDelRuntime', () => {
    expect(transcriptLocation(CLAUDE, deps([RUNTIME]))).toBe(RUNTIME);
  });

  it('transcriptLocation_rutaFueraDeLaListaBlanca_lanzaConLaRuta', () => {
    expect(() => transcriptLocation(CLAUDE, deps([OWN], { isAllowedTranscriptPath: () => false }))).toThrow(OWN);
  });

  it('transcriptLocation_codexConRollout_devuelveElRollout', () => {
    const rollout = '/home/u/.codex/sessions/2026/12/09/rollout-s1.jsonl';
    const d = deps([], { findCodexRollout: (home, id) => (home === '/home/u/.codex' && id === 's1' ? rollout : null) });
    expect(transcriptLocation({ ...CLAUDE, provider: 'codex' }, d)).toBe(rollout);
  });

  it('transcriptLocation_codexSinRollout_devuelveNull', () => {
    expect(transcriptLocation({ ...CLAUDE, provider: 'codex' }, deps([]))).toBeNull();
  });

  it('transcriptLocation_codexCuentaDesconocida_lanzaConElValor', () => {
    expect(() => transcriptLocation({ ...CLAUDE, provider: 'codex', accountDir: '/x' }, deps([], { codexHomeOf: () => null }))).toThrow('/x');
  });

  it('transcriptLocation_agyConBase_devuelveLaBase', () => {
    const d = deps([], { findAgyDb: (profile, _dir, id) => (profile === '/home/u/agy' && id === 's1' ? '/home/u/agy/c.db' : null) });
    expect(transcriptLocation({ ...CLAUDE, provider: 'agy' }, d)).toBe('/home/u/agy/c.db');
  });

  it('transcriptLocation_agyPerfilInvalido_lanzaConElValor', () => {
    expect(() => transcriptLocation({ ...CLAUDE, provider: 'agy', accountDir: '/nope' }, deps([], { agyProfileOf: () => null }))).toThrow('/nope');
  });

  it('transcriptLocation_sessionIdVacio_lanzaConElValor', () => {
    expect(() => transcriptLocation({ ...CLAUDE, sessionId: '  ' }, deps([OWN]))).toThrow('"  "');
  });
});

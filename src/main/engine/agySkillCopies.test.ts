import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultLinkDeps, LinkService } from '../os/linkService';
import { AGY_SKILL_COPIES_MANIFEST, createSkillSyncScheduler, syncAgySkillCopies, type AgySkillCopiesDeps } from './agySkillCopies';
import { nodeSkillCopiesFs } from './skillCopy';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function write(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
}

function skillText(name: string, version = 'v1'): string {
  return `---\nname: ${name}\ndescription: skill de prueba ${version}\n---\n`;
}

// Una skill con SKILL.md y un fichero auxiliar dentro de `dir`.
function makeSkill(dir: string, name: string, version = 'v1'): void {
  write(join(dir, 'SKILL.md'), skillText(name, version));
  write(join(dir, 'guia', 'auxiliar.md'), `auxiliar de ${name} ${version}`);
}

function setup(skills: readonly string[] = ['alfa', 'beta']) {
  const root = mkdtempSync(join(tmpdir(), 'mage-agy-copies-'));
  roots.push(root);
  const common = join(root, 'claude', 'skills');
  mkdirSync(common, { recursive: true });
  for (const name of skills) makeSkill(join(common, name), name);
  const profile = join(root, 'agy-accounts', 'gemini');
  mkdirSync(profile, { recursive: true });
  const links = new LinkService(defaultLinkDeps(() => undefined));
  const log = vi.fn();
  const deps: AgySkillCopiesDeps = { ...nodeSkillCopiesFs, links, log };
  const skillsDir = join(profile, '.agents', 'skills');
  const manifestPath = join(skillsDir, AGY_SKILL_COPIES_MANIFEST);
  const readManifest = (): { skills: Record<string, string> } => JSON.parse(readFileSync(manifestPath, 'utf8')) as { skills: Record<string, string> };
  return { root, common, profile, links, log, deps, skillsDir, manifestPath, readManifest };
}

describe('syncAgySkillCopies', () => {
  it('syncAgySkillCopies_skillsNuevas_copiaCadaUnaConTodosSusFicherosYAnotaSuHuella', async () => {
    const { common, profile, deps, skillsDir, readManifest } = setup();

    const result = await syncAgySkillCopies(deps, profile, common);

    expect(result.copied).toEqual(['alfa', 'beta']);
    expect(lstatSync(join(skillsDir, 'alfa')).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(skillsDir, 'alfa', 'SKILL.md'), 'utf8')).toBe(skillText('alfa'));
    expect(readFileSync(join(skillsDir, 'beta', 'guia', 'auxiliar.md'), 'utf8')).toBe('auxiliar de beta v1');
    const manifest = readManifest();
    expect(Object.keys(manifest.skills)).toEqual(['alfa', 'beta']);
    expect(manifest.skills.alfa).toBe(await nodeSkillCopiesFs.fingerprint(join(common, 'alfa')));
    expect(manifest.skills.alfa).not.toBe(manifest.skills.beta);
  });

  it('syncAgySkillCopies_segundoLanzamientoSinCambios_noCopiaNiEscribeNada', async () => {
    const { common, profile, deps } = setup();
    await syncAgySkillCopies(deps, profile, common);
    const copySkill = vi.fn(deps.copySkill);
    const writeFile = vi.fn(deps.writeFile);

    const result = await syncAgySkillCopies({ ...deps, copySkill, writeFile }, profile, common);

    expect(result).toMatchObject({ copied: [], unchanged: ['alfa', 'beta'], removed: [], skipped: [], failed: [] });
    expect(copySkill).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('syncAgySkillCopies_skillCambiada_actualizaSoloEsaYSuCopiaQuedaIgualQueLaOriginal', async () => {
    const { common, profile, deps, skillsDir, readManifest } = setup();
    await syncAgySkillCopies(deps, profile, common);
    const beforeBeta = readManifest().skills.beta;
    write(join(common, 'alfa', 'guia', 'auxiliar.md'), 'auxiliar de alfa v2');
    write(join(common, 'alfa', 'nuevo.md'), 'fichero nuevo');
    const copySkill = vi.fn(deps.copySkill);

    const result = await syncAgySkillCopies({ ...deps, copySkill }, profile, common);

    expect(result.copied).toEqual(['alfa']);
    expect(result.unchanged).toEqual(['beta']);
    expect(copySkill).toHaveBeenCalledTimes(1);
    expect(readFileSync(join(skillsDir, 'alfa', 'guia', 'auxiliar.md'), 'utf8')).toBe('auxiliar de alfa v2');
    expect(existsSync(join(skillsDir, 'alfa', 'nuevo.md'))).toBe(true);
    expect(readManifest().skills.beta).toBe(beforeBeta);
    expect(readManifest().skills.alfa).toBe(await nodeSkillCopiesFs.fingerprint(join(common, 'alfa')));
  });

  it('syncAgySkillCopies_skillNuevaEnLaComun_laAnadeSinTocarLasQueYaEstaban', async () => {
    const { common, profile, deps, skillsDir, readManifest } = setup();
    await syncAgySkillCopies(deps, profile, common);
    makeSkill(join(common, 'gamma'), 'gamma');

    const result = await syncAgySkillCopies(deps, profile, common);

    expect(result.copied).toEqual(['gamma']);
    expect(result.unchanged).toEqual(['alfa', 'beta']);
    expect(existsSync(join(skillsDir, 'gamma', 'SKILL.md'))).toBe(true);
    expect(Object.keys(readManifest().skills)).toEqual(['alfa', 'beta', 'gamma']);
  });

  it('syncAgySkillCopies_skillBorradaDeLaComun_borraSuCopiaYLaSacaDeLaLista', async () => {
    const { common, profile, deps, skillsDir, readManifest } = setup();
    await syncAgySkillCopies(deps, profile, common);
    rmSync(join(common, 'beta'), { recursive: true });

    const result = await syncAgySkillCopies(deps, profile, common);

    expect(result.removed).toEqual(['beta']);
    expect(existsSync(join(skillsDir, 'beta'))).toBe(false);
    expect(existsSync(join(skillsDir, 'alfa', 'SKILL.md'))).toBe(true);
    expect(Object.keys(readManifest().skills)).toEqual(['alfa']);
  });

  it('syncAgySkillCopies_carpetaAjenaConElNombreDeUnaSkill_noLaTocaYLaDejaFueraDeLaLista', async () => {
    const { common, profile, deps, skillsDir, readManifest } = setup();
    write(join(skillsDir, 'alfa', 'SKILL.md'), 'la skill del propio usuario');

    const result = await syncAgySkillCopies(deps, profile, common);

    expect(result.skipped).toEqual(['alfa']);
    expect(result.copied).toEqual(['beta']);
    expect(readFileSync(join(skillsDir, 'alfa', 'SKILL.md'), 'utf8')).toBe('la skill del propio usuario');
    expect(Object.keys(readManifest().skills)).toEqual(['beta']);
    expect(deps.log).toHaveBeenCalledWith('warn', expect.any(String), expect.objectContaining({ name: 'alfa' }));
  });

  it('syncAgySkillCopies_carpetaAjenaQueNoEstaEnLaComun_laConservaAunqueNoSeaDeMage', async () => {
    const { common, profile, deps, skillsDir } = setup();
    write(join(skillsDir, 'solo-mia', 'SKILL.md'), skillText('solo-mia'));
    await syncAgySkillCopies(deps, profile, common);

    const second = await syncAgySkillCopies(deps, profile, common);

    expect(second.removed).toEqual([]);
    expect(existsSync(join(skillsDir, 'solo-mia', 'SKILL.md'))).toBe(true);
  });

  it('syncAgySkillCopies_skillDeLaComunQueEsUnEnlaceDelUsuario_copiaElContenidoDeSuDestinoReal', async () => {
    const { root, common, profile, deps, links, skillsDir } = setup([]);
    makeSkill(join(root, 'repos', 'tdd'), 'tdd');
    links.createDirLink(join(root, 'repos', 'tdd'), join(common, 'tdd'));

    const result = await syncAgySkillCopies(deps, profile, common);

    expect(result.copied).toEqual(['tdd']);
    expect(lstatSync(join(skillsDir, 'tdd')).isSymbolicLink()).toBe(false);
    expect(readFileSync(join(skillsDir, 'tdd', 'guia', 'auxiliar.md'), 'utf8')).toBe('auxiliar de tdd v1');
    expect(existsSync(join(root, 'repos', 'tdd', 'SKILL.md'))).toBe(true);
  });

  it('syncAgySkillCopies_cambioEnElRepositorioDelUsuario_seVeEnLaSiguienteSincronizacion', async () => {
    const { root, common, profile, deps, links, skillsDir } = setup([]);
    makeSkill(join(root, 'repos', 'tdd'), 'tdd');
    links.createDirLink(join(root, 'repos', 'tdd'), join(common, 'tdd'));
    await syncAgySkillCopies(deps, profile, common);
    write(join(root, 'repos', 'tdd', 'guia', 'auxiliar.md'), 'editado en el repositorio');

    const result = await syncAgySkillCopies(deps, profile, common);

    expect(result.copied).toEqual(['tdd']);
    expect(readFileSync(join(skillsDir, 'tdd', 'guia', 'auxiliar.md'), 'utf8')).toBe('editado en el repositorio');
  });

  it('syncAgySkillCopies_enlaceDelUsuarioEnElSitioDeUnaSkill_noLoSigueNiLoQuita', async () => {
    const { root, common, profile, deps, links, skillsDir } = setup();
    write(join(root, 'repo-del-usuario', 'SKILL.md'), 'del usuario');
    mkdirSync(skillsDir, { recursive: true });
    links.createDirLink(join(root, 'repo-del-usuario'), join(skillsDir, 'alfa'));

    const result = await syncAgySkillCopies(deps, profile, common);

    expect(result.skipped).toEqual(['alfa']);
    expect(links.classifyLink(join(skillsDir, 'alfa'))).toBe('link');
    expect(readFileSync(join(root, 'repo-del-usuario', 'SKILL.md'), 'utf8')).toBe('del usuario');
    expect(result.copied).toEqual(['beta']);
  });

  it('syncAgySkillCopies_copiaPropiaSustituidaPorUnEnlaceDelUsuario_noLaTocaYLaOlvida', async () => {
    const { root, common, profile, deps, links, skillsDir, readManifest } = setup();
    await syncAgySkillCopies(deps, profile, common);
    rmSync(join(skillsDir, 'alfa'), { recursive: true });
    write(join(root, 'repo-del-usuario', 'SKILL.md'), 'del usuario');
    links.createDirLink(join(root, 'repo-del-usuario'), join(skillsDir, 'alfa'));

    const result = await syncAgySkillCopies(deps, profile, common);

    expect(result.skipped).toEqual(['alfa']);
    expect(existsSync(join(root, 'repo-del-usuario', 'SKILL.md'))).toBe(true);
    expect(Object.keys(readManifest().skills)).toEqual(['beta']);
  });

  it('syncAgySkillCopies_enlaceUnicoAnteriorALaComun_loRetiraSinBorrarLaComunYCopia', async () => {
    const { common, profile, deps, links, skillsDir } = setup();
    mkdirSync(join(profile, '.agents'), { recursive: true });
    links.createDirLink(common, skillsDir);

    const result = await syncAgySkillCopies(deps, profile, common);

    expect(result.legacyLinkRemoved).toBe(true);
    expect(links.classifyLink(skillsDir)).toBe('private');
    expect(readdirSync(common).sort()).toEqual(['alfa', 'beta']);
    expect(readFileSync(join(common, 'alfa', 'SKILL.md'), 'utf8')).toBe(skillText('alfa'));
    expect(realpathSync(skillsDir)).not.toBe(realpathSync(common));
    expect(existsSync(join(skillsDir, 'beta', 'guia', 'auxiliar.md'))).toBe(true);
    expect(existsSync(join(common, AGY_SKILL_COPIES_MANIFEST))).toBe(false);
  });

  it('syncAgySkillCopies_skillsEsUnEnlaceAOtraCarpeta_noEscribeNadaEnSuDestino', async () => {
    const { root, common, profile, deps, links, skillsDir } = setup();
    mkdirSync(join(root, 'skills-del-usuario', 'suya'), { recursive: true });
    mkdirSync(join(profile, '.agents'), { recursive: true });
    links.createDirLink(join(root, 'skills-del-usuario'), skillsDir);

    const result = await syncAgySkillCopies(deps, profile, common);

    expect(result.foreignLink).toBe(true);
    expect(result.copied).toEqual([]);
    expect(readdirSync(join(root, 'skills-del-usuario'))).toEqual(['suya']);
    expect(links.classifyLink(skillsDir)).toBe('link');
  });

  it('syncAgySkillCopies_nombresOcultosYCarpetasSinSkillMd_noSeCopian', async () => {
    const { common, profile, deps, skillsDir } = setup(['alfa']);
    makeSkill(join(common, '.oculta'), 'oculta');
    write(join(common, 'synced', 'dato.txt'), 'no es una skill');
    mkdirSync(join(common, '.trash'), { recursive: true });
    write(join(common, 'suelto.md'), 'un fichero suelto');

    const result = await syncAgySkillCopies(deps, profile, common);

    expect(result.copied).toEqual(['alfa']);
    expect(readdirSync(skillsDir).sort()).toEqual([AGY_SKILL_COPIES_MANIFEST, 'alfa']);
  });

  it('syncAgySkillCopies_sinCarpetaComun_noCreaNada', async () => {
    const { root, profile, deps } = setup();

    const result = await syncAgySkillCopies(deps, profile, join(root, 'no-hay-claude', 'skills'));

    expect(result).toMatchObject({ copied: [], removed: [], skipped: [] });
    expect(existsSync(join(profile, '.agents'))).toBe(false);
  });

  it('syncAgySkillCopies_copiaBorradaPorElUsuario_laRecreaAunqueLaHuellaNoCambie', async () => {
    const { common, profile, deps, skillsDir } = setup();
    await syncAgySkillCopies(deps, profile, common);
    rmSync(join(skillsDir, 'alfa'), { recursive: true });

    const result = await syncAgySkillCopies(deps, profile, common);

    expect(result.copied).toEqual(['alfa']);
    expect(existsSync(join(skillsDir, 'alfa', 'guia', 'auxiliar.md'))).toBe(true);
  });

  it('syncAgySkillCopies_listaIlegible_avisaYNoTocaLasCarpetasQueYaEstaban', async () => {
    const { common, profile, deps, skillsDir, manifestPath } = setup();
    await syncAgySkillCopies(deps, profile, common);
    writeFileSync(manifestPath, '{esto no es json');

    const result = await syncAgySkillCopies(deps, profile, common);

    expect(result.skipped).toEqual(['alfa', 'beta']);
    expect(result.removed).toEqual([]);
    expect(existsSync(join(skillsDir, 'alfa', 'SKILL.md'))).toBe(true);
    expect(deps.log).toHaveBeenCalledWith('warn', expect.any(String), expect.objectContaining({ path: manifestPath }));
  });

  it('syncAgySkillCopies_listaConUnNombreQueSaleDeLaCarpeta_noBorraNadaFueraDeLaCarpeta', async () => {
    const { root, common, profile, deps, skillsDir, manifestPath } = setup(['alfa']);
    write(join(root, 'agy-accounts', 'gemini', '.agents', 'intocable', 'dato.txt'), 'no se toca');
    mkdirSync(skillsDir, { recursive: true });
    writeFileSync(manifestPath, JSON.stringify({ skills: { '../intocable': 'abc', '..': 'abc' } }));

    const result = await syncAgySkillCopies(deps, profile, common);

    expect(result.removed).toEqual([]);
    expect(readFileSync(join(profile, '.agents', 'intocable', 'dato.txt'), 'utf8')).toBe('no se toca');
    expect(deps.log).toHaveBeenCalledWith('warn', expect.any(String), expect.objectContaining({ path: manifestPath }));
  });

  it('syncAgySkillCopies_copiaQueFallaEnUnaSkill_siguenLasDemasYSeReintentaAlLanzarDeNuevo', async () => {
    const { common, profile, deps, skillsDir, readManifest } = setup(['alfa', 'beta', 'gamma']);
    const flaky = vi.fn((src: string, dest: string) => {
      if (dest.endsWith('beta')) {
        mkdirSync(dest, { recursive: true });
        write(join(dest, 'SKILL.md'), 'a medias');
        throw new Error('disco lleno');
      }
      return nodeSkillCopiesFs.copySkill(src, dest);
    });

    const first = await syncAgySkillCopies({ ...deps, copySkill: flaky }, profile, common);

    expect(first.failed).toEqual(['beta']);
    expect(first.copied).toEqual(['alfa', 'gamma']);
    expect(deps.log).toHaveBeenCalledWith('warn', expect.any(String), expect.objectContaining({ name: 'beta', error: expect.stringContaining('disco lleno') as unknown }));
    expect(readManifest().skills.beta).toBe('');

    const second = await syncAgySkillCopies(deps, profile, common);

    expect(second.copied).toEqual(['beta']);
    expect(second.skipped).toEqual([]);
    expect(readFileSync(join(skillsDir, 'beta', 'SKILL.md'), 'utf8')).toBe(skillText('beta'));
    expect(readManifest().skills.beta).toBe(await nodeSkillCopiesFs.fingerprint(join(common, 'beta')));
  });

  // Medido con una skill de 2 000 ficheros y 50 MB: copiarla bloqueaba el hilo de main 1,3 s y la huella de cada
  // lanzamiento sin cambios, 190 ms. Ahora cede el bucle de eventos mientras lee y copia.
  it('syncAgySkillCopies_skillConMuchosFicheros_cedeElBucleDeEventosMientrasCopia', async () => {
    const { common, profile, deps } = setup([]);
    makeSkill(join(common, 'grande'), 'grande');
    for (let index = 0; index < 50; index += 1) write(join(common, 'grande', 'datos', `f${index}.txt`), `dato ${index}`);
    let ticked = false;
    setImmediate(() => { ticked = true; });

    const result = await syncAgySkillCopies(deps, profile, common);

    expect(result.copied).toEqual(['grande']);
    expect(ticked).toBe(true);
  });

  it.each([
    ['perfil vacio', '', join(tmpdir(), 'comun'), ''],
    ['perfil relativo', 'agy-accounts/gemini', join(tmpdir(), 'comun'), 'agy-accounts/gemini'],
    ['comun relativa', join(tmpdir(), 'perfil'), '.claude/skills', '.claude/skills'],
  ])('syncAgySkillCopies_rutaNoAbsoluta_lanzaConElValorRecibido (%s)', (_label, profile, common, received) => {
    const { deps } = setup();
    const copySkill = vi.fn();

    expect(() => syncAgySkillCopies({ ...deps, copySkill }, profile, common)).toThrow(JSON.stringify(received));
    expect(copySkill).not.toHaveBeenCalled();
  });
});

// Dos pestañas de la misma cuenta que se lanzan a la vez no copian a la vez en la misma carpeta.
describe('createSkillSyncScheduler', () => {
  function deferredRun() {
    const resolvers: Array<() => void> = [];
    const run = vi.fn((_profile: string) => new Promise<void>((resolve) => { resolvers.push(resolve); }));
    const finishNext = async (): Promise<void> => {
      resolvers.shift()?.();
      await new Promise((resolve) => setImmediate(resolve));
    };
    return { run, finishNext };
  }

  it('request_mientrasCorreUnaDelMismoPerfil_noArrancaOtraHastaQueAcabaYSoloUnaVezMas', async () => {
    const { run, finishNext } = deferredRun();
    const scheduler = createSkillSyncScheduler(run);

    const first = scheduler.request('/perfil');
    const second = scheduler.request('/perfil');
    const third = scheduler.request('/perfil');
    expect(run).toHaveBeenCalledTimes(1);
    await finishNext();
    expect(run).toHaveBeenCalledTimes(2);
    await finishNext();

    await Promise.all([first, second, third]);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('request_perfilesDistintos_correnALaVez', () => {
    const { run } = deferredRun();
    const scheduler = createSkillSyncScheduler(run);

    void scheduler.request('/perfil-a');
    void scheduler.request('/perfil-b');

    expect(run.mock.calls.map(([profile]) => profile)).toEqual(['/perfil-a', '/perfil-b']);
  });

  it('request_unaQueFalla_rechazaYLaSiguienteVuelveAEmpezar', async () => {
    const run = vi.fn().mockRejectedValueOnce(new Error('disco lleno')).mockResolvedValue(undefined);
    const scheduler = createSkillSyncScheduler(run);

    await expect(scheduler.request('/perfil')).rejects.toThrow('disco lleno');
    await scheduler.request('/perfil');

    expect(run).toHaveBeenCalledTimes(2);
  });
});

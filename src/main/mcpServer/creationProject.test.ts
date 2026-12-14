import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveCreationProject } from './creationProject';
import type { CreationProjectInput, ProjectRef } from './creationProject';
import { MageValidationError } from './errors';

const ROOT = resolve('/work');
const app: ProjectRef = { id: 'p-app', name: 'App', cwd: resolve(ROOT, 'app') };
const appWeb: ProjectRef = { id: 'p-web', name: 'Web', cwd: resolve(ROOT, 'app', 'web') };
const docs: ProjectRef = { id: 'p-docs', name: 'Docs', cwd: null };
const PROJECTS = [app, appWeb, docs];

const input = (over: Partial<CreationProjectInput> = {}): CreationProjectInput => ({
  detached: false, cwd: resolve(ROOT, 'otra'), projects: PROJECTS, creatorProjectId: null, caseInsensitivePaths: false, ...over,
});

describe('resolveCreationProject', () => {
  it('resolveCreationProject_pedidoPorId_eseProyecto', () => {
    expect(resolveCreationProject(input({ requested: 'p-docs', creatorProjectId: 'p-app' }))).toBe(docs);
  });
  it('resolveCreationProject_pedidoPorNombreSinMayusculas_eseProyecto', () => {
    expect(resolveCreationProject(input({ requested: 'dOCS' }))).toBe(docs);
  });
  it('resolveCreationProject_nombreAmbiguo_lanzaConElValor', () => {
    const twins = [...PROJECTS, { id: 'p-docs2', name: 'docs', cwd: null }];
    expect(() => resolveCreationProject(input({ projects: twins, requested: 'Docs' }))).toThrow(new MageValidationError('unknown_project: Docs'));
  });
  it('resolveCreationProject_desconocido_lanzaUnknownProject', () => {
    expect(() => resolveCreationProject(input({ requested: 'Nada' }))).toThrow(MageValidationError);
    expect(() => resolveCreationProject(input({ requested: 'Nada' }))).toThrow('unknown_project: Nada');
  });
  it('resolveCreationProject_detachedConCwdDentro_elDeLaCarpeta', () => {
    expect(resolveCreationProject(input({ detached: true, cwd: resolve(ROOT, 'app', 'src'), creatorProjectId: 'p-docs' }))).toBe(app);
  });
  it('resolveCreationProject_detachedLaPropiaCarpeta_elDeLaCarpeta', () => {
    expect(resolveCreationProject(input({ detached: true, cwd: resolve(ROOT, 'app') }))).toBe(app);
  });
  it('resolveCreationProject_detachedCwdHermanoConPrefijo_noCasa', () => {
    expect(resolveCreationProject(input({ detached: true, cwd: resolve(ROOT, 'apple') }))).toBeNull();
  });
  it('resolveCreationProject_detachedDosCarpetasAnidadas_laMasProfunda', () => {
    expect(resolveCreationProject(input({ detached: true, cwd: resolve(ROOT, 'app', 'web', 'src') }))).toBe(appWeb);
  });
  it('resolveCreationProject_detachedRutaConOtrasMayusculasEnWindows_casa', () => {
    expect(resolveCreationProject(input({ detached: true, cwd: resolve(ROOT, 'APP', 'src'), caseInsensitivePaths: true }))).toBe(app);
  });
  it('resolveCreationProject_detachedRutaConOtrasMayusculasSinWindows_noCasa', () => {
    expect(resolveCreationProject(input({ detached: true, cwd: resolve(ROOT, 'APP', 'src') }))).toBeNull();
  });
  it('resolveCreationProject_detachedSinCarpetaQueCase_elDeLaCreadora', () => {
    expect(resolveCreationProject(input({ detached: true, creatorProjectId: 'p-docs' }))).toBe(docs);
  });
  it('resolveCreationProject_subsesionNormalSinPedido_elDeLaCreadora', () => {
    expect(resolveCreationProject(input({ cwd: resolve(ROOT, 'app', 'src'), creatorProjectId: 'p-docs' }))).toBe(docs);
  });
  it('resolveCreationProject_nadaCasa_ninguno', () => {
    expect(resolveCreationProject(input({ detached: true }))).toBeNull();
    expect(resolveCreationProject(input({ projects: [] }))).toBeNull();
  });
  it('resolveCreationProject_creadoraConProyectoBorrado_ninguno', () => {
    expect(resolveCreationProject(input({ creatorProjectId: 'p-borrado' }))).toBeNull();
  });
});

import { execFileSync } from 'node:child_process';
import { closeSync, createReadStream, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync, symlinkSync, writeFileSync, type BigIntStats } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openRegularFile, type RegularFileOps } from './openRegularFile';

const temporaryDirs: string[] = [];
function temporaryDir(): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'mage-open-regular-')));
  temporaryDirs.push(dir);
  return dir;
}
afterEach(() => {
  // Todos los destinos son directorios temporales creados por este fichero.
  for (const dir of temporaryDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function canCreateSymlinks(): boolean {
  const dir = temporaryDir();
  writeFileSync(join(dir, 'a'), 'x');
  try {
    symlinkSync(join(dir, 'a'), join(dir, 'b'));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EPERM') return false;
    throw error;
  }
}

async function bytesOf(body: ReturnType<NonNullable<ReturnType<typeof openRegularFile>>['body']>): Promise<string> {
  return new Response(body).text();
}

describe('openRegularFile (sistema de ficheros real)', () => {
  it('openRegularFile_regularFile_sizeAndBytesFromTheSameDescriptor', async () => {
    const path = join(temporaryDir(), 'a.png');
    writeFileSync(path, 'PNGDATA');

    const opened = openRegularFile(path);

    expect(opened?.size).toBe(7);
    expect(await bytesOf(opened!.body())).toBe('PNGDATA');
  });

  it('openRegularFile_emptyFile_sizeZero', () => {
    const path = join(temporaryDir(), 'a.png');
    writeFileSync(path, '');

    const opened = openRegularFile(path);

    expect(opened?.size).toBe(0);
    opened?.close();
  });

  it('openRegularFile_missing_null', () => {
    expect(openRegularFile(join(temporaryDir(), 'no-existe.png'))).toBeNull();
  });

  it('openRegularFile_directoryNamedLikeAPdf_null', () => {
    const path = join(temporaryDir(), 'datos.pdf');
    mkdirSync(path);

    expect(openRegularFile(path)).toBeNull();
  });

  it('openRegularFile_emptyPath_throwsWithValue', () => {
    expect(() => openRegularFile('  ')).toThrow(/"  "/);
  });

  // Un FIFO sin escritor cuelga un `open` normal: solo existe en POSIX.
  it.skipIf(process.platform === 'win32')('openRegularFile_fifoNamedLikeAPdf_nullWithoutBlocking', () => {
    const path = join(temporaryDir(), 'informe.pdf');
    execFileSync('mkfifo', [path]);

    expect(openRegularFile(path)).toBeNull();
  });

  // Saltado (no pasado en falso) si el sistema no deja crear enlaces simbólicos: Windows sin modo desarrollador ni privilegio.
  it.skipIf(!canCreateSymlinks())('openRegularFile_symlinkAsTheLastComponent_null', () => {
    // El token se emitió para la ruta real `target.png`; ahora esa ruta es un enlace a otro fichero.
    const dir = temporaryDir();
    writeFileSync(join(dir, 'secreto.png'), 'SECRETO');
    const link = join(dir, 'target.png');
    symlinkSync(join(dir, 'secreto.png'), link);

    expect(openRegularFile(link)).toBeNull();
  });

  it('close_afterOpenWithoutReading_releasesTheDescriptorOnce', () => {
    const path = join(temporaryDir(), 'a.png');
    writeFileSync(path, 'x');
    const opened = openRegularFile(path)!;

    opened.close();

    // Un segundo cierre no hace nada (no cierra el descriptor de otro fichero que lo haya reutilizado).
    expect(() => opened.close()).not.toThrow();
  });
});

// La carrera de comprobación y uso, montada con llamadas al sistema inyectadas: el fichero «cambia» justo después de abrir.
describe('openRegularFile (carrera del enlace)', () => {
  const PATH = process.platform === 'win32' ? 'C:\\proj\\a.png' : '/proj/a.png';

  function stats(overrides: { isFile?: boolean; dev?: bigint; ino?: bigint; size?: bigint } = {}): BigIntStats {
    const { isFile = true, dev = 1n, ino = 10n, size = 5n } = overrides;
    return { isFile: () => isFile, dev, ino, size } as unknown as BigIntStats;
  }

  function ops(overrides: Partial<RegularFileOps> = {}): RegularFileOps & { readonly close: ReturnType<typeof vi.fn> } {
    return {
      open: () => 7,
      close: vi.fn(),
      fstat: () => stats(),
      lstat: () => stats(),
      realPathOf: (path) => path,
      createStream: (descriptor) => createReadStream('', { fd: descriptor }),
      ...overrides,
    } as RegularFileOps & { readonly close: ReturnType<typeof vi.fn> };
  }

  it('openRegularFile_pathNowPointsToAnotherFile_nullAndClosesTheDescriptor', () => {
    // El descriptor es del fichero Y (ino 99) al que apuntaba el enlace al abrir; la ruta ya es otro fichero (ino 10).
    const fake = ops({ fstat: () => stats({ ino: 99n }) });

    expect(openRegularFile(PATH, fake)).toBeNull();
    expect(fake.close).toHaveBeenCalledWith(7);
  });

  it('openRegularFile_pathNowResolvesElsewhere_nullAndClosesTheDescriptor', () => {
    // Un componente intermedio pasó a ser un enlace: la ruta real de la ruta aprobada ya no es ella misma.
    const fake = ops({ realPathOf: () => '/otro/a.png' });

    expect(openRegularFile(PATH, fake)).toBeNull();
    expect(fake.close).toHaveBeenCalledWith(7);
  });

  it('openRegularFile_pathIsNowALinkOrGone_nullAndClosesTheDescriptor', () => {
    expect(openRegularFile(PATH, ops({ lstat: () => stats({ isFile: false }) }))).toBeNull();
    expect(openRegularFile(PATH, ops({ lstat: () => undefined }))).toBeNull();
  });

  it('openRegularFile_descriptorIsNotRegular_nullAndClosesTheDescriptor', () => {
    const fake = ops({ fstat: () => stats({ isFile: false }) });

    expect(openRegularFile(PATH, fake)).toBeNull();
    expect(fake.close).toHaveBeenCalledWith(7);
  });

  it('openRegularFile_sameFileAfterOpening_sizeFromTheDescriptor', () => {
    const fake = ops({ fstat: () => stats({ size: 1234n }) });

    const opened = openRegularFile(PATH, fake);

    expect(opened?.size).toBe(1234);
    expect(fake.close).not.toHaveBeenCalled();
  });

  it('openRegularFile_openFailsWithAnErrorThatIsNotMissing_throwsWithTheCause', () => {
    const denied = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });

    expect(() => openRegularFile(PATH, ops({ open: () => { throw denied; } }))).toThrow(/EACCES/);
  });

  it('openRegularFile_openFailsWithMissingCodes_null', () => {
    for (const code of ['ENOENT', 'ENOTDIR', 'ELOOP']) {
      const missing = Object.assign(new Error(code), { code });

      expect(openRegularFile(PATH, ops({ open: () => { throw missing; } }))).toBeNull();
    }
  });

  it('openRegularFile_realDescriptorSanity_fstatAndLstatAgree', () => {
    // Control de la prueba: con el sistema real, el mismo fichero da el mismo dev/ino por descriptor y por ruta.
    const path = join(temporaryDir(), 'a.png');
    writeFileSync(path, 'x');
    const descriptor = openSync(path, 'r');
    try {
      const byDescriptor = fstatSync(descriptor, { bigint: true });
      const byPath = lstatSync(path, { bigint: true });
      expect([byDescriptor.dev, byDescriptor.ino]).toEqual([byPath.dev, byPath.ino]);
    } finally {
      closeSync(descriptor);
    }
  });
});

import { strToU8, zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { localized, UserFacingError } from '@shared/i18n/localizedText';
import { MAX_MEDIA_BYTES } from './mediaProtocol';
import { MAX_PROJECT_FILE_BYTES, ProjectFileService, type ProjectFileDeps } from './projectFileService';
import { MAX_XLSX_BYTES } from './xlsxReader';

const CWD = process.platform === 'win32' ? 'C:\\proj' : '/proj';
const FILE = process.platform === 'win32' ? 'C:\\proj\\plan.md' : '/proj/plan.md';
const OUTSIDE = process.platform === 'win32' ? 'C:\\otro\\secreto.md' : '/otro/secreto.md';
// Un plan del CLI: vive en `<configDir>/plans`, fuera del cwd de cualquier conversacion. Aqui se
// simula con el predicado inyectado, que en main es un whitelisting por patron bajo HOME.
const PLAN = process.platform === 'win32' ? 'C:\\Users\\u\\.claude\\plans\\mellow-seal.md' : '/home/u/.claude/plans/mellow-seal.md';

function service(files: Record<string, { readonly content: string; readonly mtimeMs: number }>, overrides: Partial<ProjectFileDeps> = {}) {
  const writeFile = vi.fn((path: string, content: string) => {
    files[path] = { content, mtimeMs: (files[path]?.mtimeMs ?? 0) + 1000 };
  });
  const svc = new ProjectFileService({
    isRegularFile: (path) => path in files,
    readFile: (path) => files[path]?.content ?? '',
    writeFile,
    mtimeMs: (path) => files[path]?.mtimeMs ?? null,
    byteLength: (path) => Buffer.byteLength(files[path]?.content ?? '', 'utf8'),
    // Por defecto NADA de fuera del cwd: cada test que quiera la segunda raiz la declara.
    isAllowedOutsideCwd: () => false,
    isApprovedOutside: () => false,
    isTouchedByConversation: () => false,
    isBinary: () => false,
    issueMediaUrl: (_realPath, mtimeMs) => `mage-file://v/tok?v=${mtimeMs}`,
    countPages: () => null,
    readBytes: (path) => strToU8(files[path]?.content ?? ''),
    ...overrides,
  });
  return { svc, writeFile, files };
}

describe('ProjectFileService.read', () => {
  it('read_ficheroDentroDelCwd_devuelveContenidoYMtime', () => {
    const { svc } = service({ [FILE]: { content: '# Plan', mtimeMs: 111 } });

    expect(svc.read({ cwd: CWD, path: FILE })).toEqual({ path: FILE, content: '# Plan', mtimeMs: 111, tooLarge: false });
  });

  it('read_ficheroQueNoExiste_contentNullSinLanzar', () => {
    // El agente pudo crearlo y borrarlo despues: se dice, no se finge un fichero vacio.
    const { svc } = service({});

    expect(svc.read({ cwd: CWD, path: FILE })).toEqual({ path: FILE, content: null, mtimeMs: null, tooLarge: false });
  });

  it('read_noEsUnFicheroRegular_contentNullSinAbrirlo', () => {
    // Carpeta, FIFO, socket o dispositivo: abrirlos para mirar los primeros bytes puede lanzar o bloquear main.
    const isBinary = vi.fn(() => false);
    const readFile = vi.fn(() => '');
    const { svc } = service({}, { isRegularFile: () => false, isBinary, readFile });

    expect(svc.read({ cwd: CWD, path: FILE })).toEqual({ path: FILE, content: null, mtimeMs: null, tooLarge: false });
    expect(isBinary).not.toHaveBeenCalled();
    expect(readFile).not.toHaveBeenCalled();
  });

  it('read_ficheroVacio_devuelveCadenaVacia', () => {
    // Vacio no es lo mismo que ausente.
    const { svc } = service({ [FILE]: { content: '', mtimeMs: 5 } });

    expect(svc.read({ cwd: CWD, path: FILE })).toMatchObject({ content: '', mtimeMs: 5 });
  });

  it('read_ficheroEnorme_noLoCargaYLoDice', () => {
    const { svc } = service({ [FILE]: { content: 'x', mtimeMs: 7 } }, { byteLength: () => MAX_PROJECT_FILE_BYTES + 1 });

    expect(svc.read({ cwd: CWD, path: FILE })).toMatchObject({ content: null, tooLarge: true });
  });

  it('read_fueraDelCwdSinAprobar_devuelveOutsideCwd', () => {
    const { svc } = service({ [OUTSIDE]: { content: 'secreto', mtimeMs: 1 } });

    expect(svc.read({ cwd: CWD, path: OUTSIDE })).toMatchObject({ content: null, outsideCwd: true });
  });

  it('read_rutaConSaltoHaciaArriba_quedaFueraSinContenido', () => {
    // El caso que un `startsWith` de cadenas no detecta.
    const { svc } = service({});

    expect(svc.read({ cwd: CWD, path: '../otro/secreto.md' })).toMatchObject({ content: null, outsideCwd: true });
  });

  it('read_rutaHermanaConElMismoPrefijo_quedaFueraSinContenido', () => {
    // "C:\proj-otro" empieza por "C:\proj" y NO esta dentro: es el otro caso que mata al `startsWith`.
    const { svc } = service({});
    const hermana = process.platform === 'win32' ? 'C:\\proj-otro\\x.md' : '/proj-otro/x.md';

    expect(svc.read({ cwd: CWD, path: hermana })).toMatchObject({ content: null, outsideCwd: true });
  });

  it('read_elPropioCwd_quedaFueraSinContenido', () => {
    const { svc } = service({});

    expect(svc.read({ cwd: CWD, path: CWD })).toMatchObject({ content: null, outsideCwd: true });
  });

  it('read_cwdVacio_lanzaConElValorRecibido', () => {
    const { svc } = service({});

    expect(() => svc.read({ cwd: '   ', path: FILE })).toThrow(/Carpeta de la conversación vacía/);
  });

  it('read_rutaVacia_lanza', () => {
    const { svc } = service({});

    expect(() => svc.read({ cwd: CWD, path: '' })).toThrow(/Ruta de fichero vacía/);
  });

  it('read_rutaRelativaDentroDelCwd_seResuelveContraElCwd', () => {
    const { svc } = service({ [FILE]: { content: '# Plan', mtimeMs: 3 } });

    expect(svc.read({ cwd: CWD, path: 'plan.md' })).toMatchObject({ path: FILE, content: '# Plan' });
  });

  it('read_nulInFirstBytes_binaryNoContent', () => {
    const readFile = vi.fn(() => 'no se debe leer');
    const { svc } = service({ [FILE]: { content: 'x', mtimeMs: 9 } }, { isBinary: () => true, readFile });

    expect(svc.read({ cwd: CWD, path: FILE })).toEqual({ path: FILE, content: null, mtimeMs: 9, tooLarge: false, binary: true });
    expect(readFile).not.toHaveBeenCalled();
  });

  it('read_bigBinary_binaryWinsOverTooLarge', () => {
    // Un binario grande se dice «binario» (ábrelo fuera), no «demasiado grande».
    const { svc } = service({ [FILE]: { content: 'x', mtimeMs: 9 } }, { isBinary: () => true, byteLength: () => MAX_PROJECT_FILE_BYTES + 1 });

    expect(svc.read({ cwd: CWD, path: FILE })).toMatchObject({ content: null, binary: true, tooLarge: false });
  });

  it('read_missingFile_doesNotAskIfBinary', () => {
    const isBinary = vi.fn(() => true);
    const { svc } = service({}, { isBinary });

    expect(svc.read({ cwd: CWD, path: FILE })).toEqual({ path: FILE, content: null, mtimeMs: null, tooLarge: false });
    expect(isBinary).not.toHaveBeenCalled();
  });
});

describe('ProjectFileService.media', () => {
  const IMAGE = process.platform === 'win32' ? 'C:\\proj\\img\\a.png' : '/proj/img/a.png';
  const DOC = process.platform === 'win32' ? 'C:\\proj\\doc.pdf' : '/proj/doc.pdf';

  it('media_insideCwd_okWithUrl', () => {
    const { svc } = service({ [IMAGE]: { content: 'PNG', mtimeMs: 77 } });

    expect(svc.media({ cwd: CWD, path: 'img/a.png' })).toEqual({ kind: 'ok', url: 'mage-file://v/tok?v=77', bytes: 3, mtimeMs: 77 });
  });

  it('media_pdf_okWithPagesWhenCountable', () => {
    const countPages = vi.fn(() => 3);
    const { svc } = service({ [DOC]: { content: '%PDF', mtimeMs: 5 } }, { countPages });

    expect(svc.media({ cwd: CWD, path: 'doc.pdf' })).toMatchObject({ kind: 'ok', pages: 3 });
    expect(countPages).toHaveBeenCalledWith(DOC);
  });

  it('media_pdfWithoutCountablePages_noPagesKey', () => {
    const { svc } = service({ [DOC]: { content: '%PDF', mtimeMs: 5 } });

    expect(svc.media({ cwd: CWD, path: 'doc.pdf' })).not.toHaveProperty('pages');
  });

  it('media_image_neverCountsPages', () => {
    const countPages = vi.fn(() => 3);
    const { svc } = service({ [IMAGE]: { content: 'PNG', mtimeMs: 1 } }, { countPages });

    svc.media({ cwd: CWD, path: 'img/a.png' });

    expect(countPages).not.toHaveBeenCalled();
  });

  it('media_outsideNotTouched_outside', () => {
    const outside = process.platform === 'win32' ? 'C:\\otro\\x.png' : '/otro/x.png';
    const issueMediaUrl = vi.fn(() => 'mage-file://v/no');
    const { svc } = service({ [outside]: { content: 'PNG', mtimeMs: 1 } }, { issueMediaUrl });

    expect(svc.media({ cwd: CWD, path: outside })).toEqual({ kind: 'outside' });
    expect(issueMediaUrl).not.toHaveBeenCalled();
  });

  it('media_outsideButTouched_ok', () => {
    const outside = process.platform === 'win32' ? 'C:\\otro\\x.png' : '/otro/x.png';
    const { svc } = service({ [outside]: { content: 'PNG', mtimeMs: 1 } }, { isTouchedByConversation: (p) => p === outside });

    expect(svc.media({ cwd: CWD, path: outside })).toMatchObject({ kind: 'ok' });
  });

  it('media_htmlExtension_throwsWithPath', () => {
    const html = process.platform === 'win32' ? 'C:\\proj\\pagina.html' : '/proj/pagina.html';
    const issueMediaUrl = vi.fn(() => 'mage-file://v/no');
    const { svc } = service({ [html]: { content: '<b>', mtimeMs: 1 } }, { issueMediaUrl });

    expect(() => svc.media({ cwd: CWD, path: 'pagina.html' })).toThrow(/pagina\.html/);
    expect(issueMediaUrl).not.toHaveBeenCalled();
  });

  it('media_credentialsName_throws', () => {
    const secret = process.platform === 'win32' ? 'C:\\proj\\.credentials.json' : '/proj/.credentials.json';
    const { svc } = service({ [secret]: { content: 'token', mtimeMs: 1 } });

    expect(() => svc.media({ cwd: CWD, path: '.credentials.json' })).toThrow(/\.credentials\.json/);
  });

  it('media_missingFile_missing', () => {
    const { svc } = service({});

    expect(svc.media({ cwd: CWD, path: 'img/a.png' })).toEqual({ kind: 'missing' });
  });

  it.each(['datos.pdf', 'img/carpeta.png'])('media_%sNoEsUnFicheroRegular_missingSinEmitirNiContar', (name) => {
    // Una carpeta o un FIFO con nombre de imagen: «existe» (tiene mtime) pero no es un fichero. Es lo mismo que no existir.
    const issueMediaUrl = vi.fn(() => 'mage-file://v/tok');
    const countPages = vi.fn(() => 1);
    const { svc } = service({}, { mtimeMs: () => 5, byteLength: () => 0, isRegularFile: () => false, issueMediaUrl, countPages });

    expect(svc.media({ cwd: CWD, path: name })).toEqual({ kind: 'missing' });
    expect(issueMediaUrl).not.toHaveBeenCalled();
    expect(countPages).not.toHaveBeenCalled();
  });

  it('media_overCap_tooLargeWithBytes', () => {
    const { svc } = service({ [IMAGE]: { content: 'PNG', mtimeMs: 1 } }, { byteLength: () => MAX_MEDIA_BYTES + 1 });

    expect(svc.media({ cwd: CWD, path: 'img/a.png' })).toEqual({ kind: 'tooLarge', bytes: MAX_MEDIA_BYTES + 1 });
  });

  it('media_emptyCwd_throwsWithValue', () => {
    const { svc } = service({});

    expect(() => svc.media({ cwd: '  ', path: 'a.png' })).toThrow(/Carpeta de la conversación vacía/);
  });
});

// Un libro de una hoja con una celda, el mínimo que lee `readXlsx`.
function tinyWorkbook(): Uint8Array {
  return zipSync({
    'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="Datos" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1"><v>42</v></c></row></sheetData></worksheet>'),
  });
}

describe('ProjectFileService.sheet', () => {
  const BOOK = process.platform === 'win32' ? 'C:\\proj\\libro.xlsx' : '/proj/libro.xlsx';

  it('sheet_xlsxInsideCwd_readsBytesAndReturnsTheView', () => {
    const readBytes = vi.fn(() => tinyWorkbook());
    const { svc } = service({ [BOOK]: { content: 'zip', mtimeMs: 5 } }, { readBytes });

    const view = svc.sheet({ cwd: CWD, path: 'libro.xlsx', sheetIndex: 0 });

    expect(view).toEqual({ kind: 'ok', view: { sheets: ['Datos'], sheetIndex: 0, rows: [['42']], truncatedRows: false, truncatedCols: false } });
    expect(readBytes).toHaveBeenCalledWith(BOOK);
  });

  it('sheet_xlsmUppercaseExtension_accepted', () => {
    const upper = process.platform === 'win32' ? 'C:\\proj\\MACROS.XLSM' : '/proj/MACROS.XLSM';
    const { svc } = service({ [upper]: { content: 'zip', mtimeMs: 5 } }, { readBytes: tinyWorkbook });

    expect(svc.sheet({ cwd: CWD, path: 'MACROS.XLSM', sheetIndex: 0 })).toMatchObject({ kind: 'ok', view: { rows: [['42']] } });
  });

  it('sheet_csvExtension_throwsWithPath', () => {
    const csv = process.platform === 'win32' ? 'C:\\proj\\t.csv' : '/proj/t.csv';
    const readBytes = vi.fn(() => tinyWorkbook());
    const { svc } = service({ [csv]: { content: 'a;b', mtimeMs: 1 } }, { readBytes });

    expect(() => svc.sheet({ cwd: CWD, path: 't.csv', sheetIndex: 0 })).toThrow(/t\.csv/);
    expect(readBytes).not.toHaveBeenCalled();
  });

  it.each([-1, 1.5, Number.NaN])('sheet_invalidIndex_throwsWithValue (%s)', (sheetIndex) => {
    const readBytes = vi.fn(() => tinyWorkbook());
    const { svc } = service({ [BOOK]: { content: 'zip', mtimeMs: 5 } }, { readBytes });

    expect(() => svc.sheet({ cwd: CWD, path: 'libro.xlsx', sheetIndex })).toThrow(new RegExp(String(sheetIndex)));
    expect(readBytes).not.toHaveBeenCalled();
  });

  it('sheet_outsideNotApproved_asksForApprovalAndReadsNothing', () => {
    const outside = process.platform === 'win32' ? 'C:\\otro\\libro.xlsx' : '/otro/libro.xlsx';
    const readBytes = vi.fn(() => tinyWorkbook());
    const { svc } = service({ [outside]: { content: 'zip', mtimeMs: 5 } }, { readBytes });

    expect(svc.sheet({ cwd: CWD, path: outside, sheetIndex: 0 })).toEqual({ kind: 'outside' });
    expect(readBytes).not.toHaveBeenCalled();
  });

  it('sheet_outsideApproved_readsTheSheet', () => {
    const outside = process.platform === 'win32' ? 'C:\\otro\\libro.xlsx' : '/otro/libro.xlsx';
    const { svc } = service({ [outside]: { content: 'zip', mtimeMs: 5 } }, { readBytes: tinyWorkbook, isApprovedOutside: (p) => p === outside });

    expect(svc.sheet({ cwd: CWD, path: outside, sheetIndex: 0 })).toMatchObject({ kind: 'ok', view: { rows: [['42']] } });
  });

  it('sheet_outsideNotWorkbook_throwsWithPath', () => {
    const outside = process.platform === 'win32' ? 'C:\\otro\\t.csv' : '/otro/t.csv';
    const { svc } = service({ [outside]: { content: 'a;b', mtimeMs: 1 } });

    expect(() => svc.sheet({ cwd: CWD, path: outside, sheetIndex: 0 })).toThrow(/t\.csv/);
  });

  it('sheet_outsideButTouched_reads', () => {
    const outside = process.platform === 'win32' ? 'C:\\otro\\libro.xlsx' : '/otro/libro.xlsx';
    const { svc } = service({ [outside]: { content: 'zip', mtimeMs: 5 } }, { readBytes: tinyWorkbook, isTouchedByConversation: (p) => p === outside });

    expect(svc.sheet({ cwd: CWD, path: outside, sheetIndex: 0 })).toMatchObject({ kind: 'ok', view: { rows: [['42']] } });
  });

  it('sheet_missingFile_throwsWithPath', () => {
    const { svc } = service({});

    expect(() => svc.sheet({ cwd: CWD, path: 'libro.xlsx', sheetIndex: 0 })).toThrow(/libro\.xlsx/);
  });

  it('sheet_overCap_throwsUserFacingWithoutReading', () => {
    const readBytes = vi.fn(() => tinyWorkbook());
    const { svc } = service({ [BOOK]: { content: 'zip', mtimeMs: 5 } }, { readBytes, byteLength: () => MAX_XLSX_BYTES + 1 });

    const thrown = (() => {
      try {
        svc.sheet({ cwd: CWD, path: 'libro.xlsx', sheetIndex: 0 });
      } catch (error) {
        return error;
      }
      return null;
    })();

    expect(thrown).toBeInstanceOf(UserFacingError);
    expect((thrown as UserFacingError).localized).toEqual(localized('errors.files.xlsxTooLarge', { bytes: String(MAX_XLSX_BYTES + 1), max: String(MAX_XLSX_BYTES) }));
    expect(readBytes).not.toHaveBeenCalled();
  });

  it('sheet_emptyCwd_throwsWithValue', () => {
    const { svc } = service({});

    expect(() => svc.sheet({ cwd: '  ', path: 'libro.xlsx', sheetIndex: 0 })).toThrow(/Carpeta de la conversación vacía/);
  });
});

describe('ProjectFileService.openablePath', () => {
  const NOTE = process.platform === 'win32' ? 'C:\\proj\\run.bat' : '/proj/run.bat';

  it('openablePath_insideCwd_returnsTheResolvedPath', () => {
    const { svc } = service({ [NOTE]: { content: 'echo', mtimeMs: 1 } });

    expect(svc.openablePath({ cwd: CWD, path: 'run.bat' })).toBe(NOTE);
  });

  it('openablePath_outsideNotTouched_throwsWithPath', () => {
    const outside = process.platform === 'win32' ? 'C:\\otro\\run.bat' : '/otro/run.bat';
    const { svc } = service({ [outside]: { content: 'echo', mtimeMs: 1 } });

    expect(() => svc.openablePath({ cwd: CWD, path: outside })).toThrow(/run\.bat/);
  });

  it('openablePath_outsideButTouched_returnsIt', () => {
    const outside = process.platform === 'win32' ? 'C:\\otro\\run.bat' : '/otro/run.bat';
    const { svc } = service({ [outside]: { content: 'echo', mtimeMs: 1 } }, { isTouchedByConversation: (p) => p === outside });

    expect(svc.openablePath({ cwd: CWD, path: outside })).toBe(outside);
  });
});

describe('ProjectFileService.write', () => {
  it('write_mtimeEsperadoCoincide_escribeYDevuelveElNuevo', () => {
    const { svc, writeFile } = service({ [FILE]: { content: 'viejo', mtimeMs: 100 } });

    const result = svc.write({ cwd: CWD, path: FILE, content: 'nuevo', expectedMtimeMs: 100 });

    expect(writeFile).toHaveBeenCalledWith(FILE, 'nuevo');
    expect(result).toMatchObject({ content: 'nuevo', mtimeMs: 1100 });
  });

  it('write_ficheroCambiadoEnDisco_lanzaYNoEscribe', () => {
    // Compare-and-swap: pisar el cambio de otro en silencio es el peor final posible.
    const { svc, writeFile } = service({ [FILE]: { content: 'lo que escribio el agente', mtimeMs: 999 } });

    expect(() => svc.write({ cwd: CWD, path: FILE, content: 'lo mio', expectedMtimeMs: 100 })).toThrow(/cambió en disco/);
    expect(() => svc.write({ cwd: CWD, path: FILE, content: 'lo mio', expectedMtimeMs: 100 })).toThrow(expect.objectContaining({ localized: localized('errors.files.changedOnDisk', { expected: '100', actual: '999' }) }));
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('write_ficheroNuevoConMtimeEsperadoNull_escribe', () => {
    // El panel leyo "no existe" y guarda: es una creacion legitima, no un conflicto.
    const { svc, writeFile } = service({});

    svc.write({ cwd: CWD, path: FILE, content: 'nuevo', expectedMtimeMs: null });

    expect(writeFile).toHaveBeenCalledWith(FILE, 'nuevo');
  });

  it('write_ficheroQueAparecioMientrasEditabas_lanza', () => {
    const { svc, writeFile } = service({ [FILE]: { content: 'lo puso otro', mtimeMs: 50 } });

    expect(() => svc.write({ cwd: CWD, path: FILE, content: 'lo mio', expectedMtimeMs: null })).toThrow(/cambió en disco/);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('write_fueraDelCwdSinAprobar_lanza', () => {
    const { svc, writeFile } = service({});

    expect(() => svc.write({ cwd: CWD, path: OUTSIDE, content: 'x', expectedMtimeMs: null })).toThrow(/no está en la carpeta de la conversación/);
    expect(() => svc.write({ cwd: CWD, path: OUTSIDE, content: 'x', expectedMtimeMs: null })).toThrow(expect.objectContaining({ localized: localized('errors.files.writeNotApproved', { path: OUTSIDE }) }));
    expect(writeFile).not.toHaveBeenCalled();
  });
});

describe('ProjectFileService — planes del CLI (fuera del cwd)', () => {
  const permitirPlanes = { isAllowedOutsideCwd: (p: string) => p === PLAN };

  it('read_planDelCli_seAbreAunqueEsteFueraDelCwd', () => {
    // El caso del reporte: el panel listaba el plan (lo escribio un `Write` de esta conversacion) y
    // luego se negaba a abrirlo porque `~/.claude/plans` no esta bajo el cwd de nadie.
    const { svc } = service({ [PLAN]: { content: '# Plan', mtimeMs: 20 } }, permitirPlanes);

    expect(svc.read({ cwd: CWD, path: PLAN })).toMatchObject({ path: PLAN, content: '# Plan' });
  });

  it('write_planDelCli_seGuardaConElMismoCompareAndSwap', () => {
    const { svc, writeFile } = service({ [PLAN]: { content: 'viejo', mtimeMs: 20 } }, permitirPlanes);

    svc.write({ cwd: CWD, path: PLAN, content: 'nuevo', expectedMtimeMs: 20 });

    expect(writeFile).toHaveBeenCalledWith(PLAN, 'nuevo');
  });

  it('write_planDelCliCambiadoPorFuera_lanzaIgual', () => {
    const { svc, writeFile } = service({ [PLAN]: { content: 'lo cambio el agente', mtimeMs: 99 } }, permitirPlanes);

    expect(() => svc.write({ cwd: CWD, path: PLAN, content: 'lo mio', expectedMtimeMs: 20 })).toThrow(/cambió en disco/);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('read_rutaDeFueraQueElWhitelistNoReconoce_sigueSinAbrirse', () => {
    // La segunda raiz no abre la mano a cualquier ruta de fuera: solo a la que main reconoce.
    const { svc } = service({ [OUTSIDE]: { content: 'secreto', mtimeMs: 1 } }, permitirPlanes);

    expect(svc.read({ cwd: CWD, path: OUTSIDE })).toMatchObject({ content: null, outsideCwd: true });
  });
});

describe('ProjectFileService — fuera del cwd aprobado por el usuario (P-028, 15)', () => {
  const aprobado = { isApprovedOutside: (p: string) => p === OUTSIDE };

  it('read_fueraAprobado_devuelveElContenido', () => {
    const { svc } = service({ [OUTSIDE]: { content: 'nota', mtimeMs: 5 } }, aprobado);

    expect(svc.read({ cwd: CWD, path: OUTSIDE })).toEqual({ path: OUTSIDE, content: 'nota', mtimeMs: 5, tooLarge: false });
  });

  it('write_fueraAprobado_escribe', () => {
    const { svc, writeFile } = service({ [OUTSIDE]: { content: 'viejo', mtimeMs: 5 } }, aprobado);

    svc.write({ cwd: CWD, path: OUTSIDE, content: 'nuevo', expectedMtimeMs: 5 });

    expect(writeFile).toHaveBeenCalledWith(OUTSIDE, 'nuevo');
  });

  it('write_fueraAprobadoCambiadoEnDisco_lanzaIgual', () => {
    const { svc, writeFile } = service({ [OUTSIDE]: { content: 'otro', mtimeMs: 9 } }, aprobado);

    expect(() => svc.write({ cwd: CWD, path: OUTSIDE, content: 'x', expectedMtimeMs: 5 })).toThrow(/cambió en disco/);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it('read_aprobarUnFichero_noApruebaSusVecinos', () => {
    const vecino = process.platform === 'win32' ? 'C:\\otro\\vecino.md' : '/otro/vecino.md';
    const { svc } = service({ [vecino]: { content: 'x', mtimeMs: 1 } }, aprobado);

    expect(svc.read({ cwd: CWD, path: vecino })).toMatchObject({ content: null, outsideCwd: true });
  });
});

describe('ProjectFileService — fuera del cwd pero tocado por la conversación', () => {
  const tocado = { isTouchedByConversation: (p: string) => p === OUTSIDE };

  it('read_outsideTouched_returnsContentWithoutOutsideFlag', () => {
    const { svc } = service({ [OUTSIDE]: { content: 'nota', mtimeMs: 5 } }, tocado);

    expect(svc.read({ cwd: CWD, path: OUTSIDE })).toEqual({ path: OUTSIDE, content: 'nota', mtimeMs: 5, tooLarge: false });
  });

  it('read_outsideNotTouched_outsideFlag', () => {
    const { svc } = service({ [OUTSIDE]: { content: 'nota', mtimeMs: 5 } }, { isTouchedByConversation: () => false });

    expect(svc.read({ cwd: CWD, path: OUTSIDE })).toMatchObject({ content: null, outsideCwd: true });
  });

  it('write_outsideTouched_writes', () => {
    const { svc, writeFile } = service({ [OUTSIDE]: { content: 'viejo', mtimeMs: 5 } }, tocado);

    svc.write({ cwd: CWD, path: OUTSIDE, content: 'nuevo', expectedMtimeMs: 5 });

    expect(writeFile).toHaveBeenCalledWith(OUTSIDE, 'nuevo');
  });

  it.each(['.credentials.json', '.claude.json', '.CREDENTIALS.JSON'])('read_touchedCredentialsFile_outsideFlag (%s)', (name) => {
    const secret = process.platform === 'win32' ? `C:\\otro\\${name}` : `/otro/${name}`;
    const { svc } = service({ [secret]: { content: 'token', mtimeMs: 1 } }, { isTouchedByConversation: () => true });

    expect(svc.read({ cwd: CWD, path: secret })).toMatchObject({ content: null, outsideCwd: true });
  });
});

import { describe, expect, it } from 'vitest';
import { ACCOUNT_FOLDER_NAME_MAX, type AccountLayoutItem } from '@shared/settings';
import {
  createFolder,
  defaultFolderName,
  dissolveFolder,
  dropActionFor,
  homeItemKey,
  layoutAfterDrop,
  materializeLayout,
  mergeIntoFolder,
  moveLayoutItem,
  removeFromFolder,
  renameFolder,
  resolveAccountLayout,
  stepBeforeKey,
  type AccountLayout,
} from './accountLayout';

const acc = (accountId: string): AccountLayoutItem => ({ kind: 'account', accountId });
const folder = (folderId: string, accountIds: readonly string[], name = 'Carpeta'): AccountLayoutItem => ({ kind: 'folder', folderId, name, accountIds });
const accounts = (...ids: string[]): { id: string }[] => ids.map((id) => ({ id }));
const keysOf = (layout: AccountLayout): string[] =>
  layout.map((item) => (item.kind === 'account' ? `a:${item.accountId}` : `f:${item.folderId}[${item.accountIds.join(',')}]`));
const resolvedKeys = (layout: AccountLayout, ids: string[], hidden: string[] = [], active = ''): string[] =>
  resolveAccountLayout(layout, accounts(...ids), hidden, active).map((item) =>
    item.kind === 'account' ? homeItemKey(item) : `${homeItemKey(item)}[${item.accounts.map((a) => a.id).join(',')}]`,
  );

describe('resolveAccountLayout', () => {
  it('resolveAccountLayout_layoutVacio_ordenDeDescubrimiento', () => {
    expect(resolvedKeys([], ['A', 'B', 'C'])).toEqual(['a:A', 'a:B', 'a:C']);
  });

  it('resolveAccountLayout_cuentaNuevaNoGuardada_alFinal', () => {
    expect(resolvedKeys([acc('C'), acc('A')], ['A', 'B', 'C'])).toEqual(['a:C', 'a:A', 'a:B']);
  });

  it('resolveAccountLayout_idDesconocido_seIgnoraSinBorrar', () => {
    // Arrange
    const layout = [acc('X'), acc('B'), acc('A')];
    // Act
    const keys = resolvedKeys(layout, ['A', 'B']);
    // Assert
    expect(keys).toEqual(['a:B', 'a:A']);
    expect(layout).toEqual([acc('X'), acc('B'), acc('A')]);
  });

  it('resolveAccountLayout_cuentaRepetida_quedaLaPrimera', () => {
    expect(resolvedKeys([acc('B'), folder('f', ['A', 'B']), acc('A')], ['A', 'B'])).toEqual(['a:B', 'f:f[A]']);
  });

  it('resolveAccountLayout_ocultaDentroDeCarpeta_noSale', () => {
    expect(resolvedKeys([folder('f', ['A', 'B'])], ['A', 'B'], ['B'])).toEqual(['f:f[A]']);
  });

  it('resolveAccountLayout_activaOculta_seVe', () => {
    expect(resolvedKeys([], ['A', 'B'], ['A', 'B'], 'B')).toEqual(['a:B']);
  });

  it('resolveAccountLayout_carpetaSinVisibles_noSePinta', () => {
    expect(resolvedKeys([folder('f', ['A', 'X']), acc('B')], ['A', 'B'], ['A'])).toEqual(['a:B']);
  });

  it('resolveAccountLayout_sinCuentas_listaVacia', () => {
    expect(resolvedKeys([acc('A')], [])).toEqual([]);
  });
});

describe('moveLayoutItem', () => {
  const layout = [acc('A'), acc('B'), folder('f', ['C']), acc('D')];

  it('moveLayoutItem_antesDeOtra_reordena', () => {
    expect(keysOf(moveLayoutItem(layout, 'a:D', 'a:B'))).toEqual(['a:A', 'a:D', 'a:B', 'f:f[C]']);
    expect(keysOf(moveLayoutItem(layout, 'f:f', 'a:A'))).toEqual(['f:f[C]', 'a:A', 'a:B', 'a:D']);
  });

  it('moveLayoutItem_beforeNull_alFinal', () => {
    expect(keysOf(moveLayoutItem(layout, 'a:A', null))).toEqual(['a:B', 'f:f[C]', 'a:D', 'a:A']);
  });

  it('moveLayoutItem_claveInexistente_lanzaConLaClave', () => {
    expect(() => moveLayoutItem(layout, 'a:Z', null)).toThrow('"a:Z"');
    expect(() => moveLayoutItem(layout, 'a:A', 'a:Z')).toThrow('"a:Z"');
    // Una cuenta dentro de una carpeta no es un elemento suelto: se saca con removeFromFolder.
    expect(() => moveLayoutItem(layout, 'a:C', null)).toThrow('"a:C"');
  });

  it('moveLayoutItem_sobreSiMisma_noCambia', () => {
    expect(moveLayoutItem(layout, 'a:B', 'a:B')).toEqual(layout);
  });
});

describe('stepBeforeKey', () => {
  const keys = ['a:A', 'a:B', 'a:C'];

  it('stepBeforeKey_izquierda_antesDeLaAnterior', () => {
    expect(stepBeforeKey(keys, 'a:C', -1)).toBe('a:B');
  });

  it('stepBeforeKey_derecha_antesDeLaSiguienteDeLaSiguiente', () => {
    expect(stepBeforeKey(keys, 'a:A', 1)).toBe('a:C');
    expect(stepBeforeKey(keys, 'a:B', 1)).toBeNull();
  });

  it('stepBeforeKey_enElExtremo_undefined', () => {
    expect(stepBeforeKey(keys, 'a:A', -1)).toBeUndefined();
    expect(stepBeforeKey(keys, 'a:C', 1)).toBeUndefined();
  });

  it('stepBeforeKey_claveQueNoSeVe_lanzaConLaClave', () => {
    expect(() => stepBeforeKey(keys, 'a:Z', 1)).toThrow('"a:Z"');
  });
});

describe('materializeLayout', () => {
  it('materializeLayout_cuentasNuevas_lasAnadeAlFinal', () => {
    expect(keysOf(materializeLayout([acc('B'), acc('X')], accounts('A', 'B', 'C')))).toEqual(['a:B', 'a:X', 'a:A', 'a:C']);
  });

  it('materializeLayout_repetidasYCarpetaVacia_normaliza', () => {
    expect(keysOf(materializeLayout([acc('A'), folder('f', ['A']), acc('A')], accounts('A')))).toEqual(['a:A']);
  });
});

describe('carpetas', () => {
  it('createFolder_cuentaSuelta_carpetaEnSuSitio', () => {
    expect(keysOf(createFolder([acc('A'), acc('B')], 'B', 'f', 'Trabajo'))).toEqual(['a:A', 'f:f[B]']);
    expect(() => createFolder([acc('A'), folder('f', ['B'])], 'A', 'f', 'X')).toThrow('"f"');
  });

  it('mergeIntoFolder_sobreCuenta_carpetaEnSuSitioConLasDos', () => {
    expect(keysOf(mergeIntoFolder([acc('A'), acc('B'), acc('C')], 'a:C', 'a:A', 'f', 'Claude'))).toEqual(['f:f[A,C]', 'a:B']);
  });

  it('mergeIntoFolder_sobreCarpeta_seAnadeAlFinal', () => {
    expect(keysOf(mergeIntoFolder([folder('f', ['A', 'B']), acc('C')], 'a:C', 'f:f', 'g', 'X'))).toEqual(['f:f[A,B,C]']);
  });

  it('mergeIntoFolder_desdeOtraCarpeta_laOrigenSeDeshaceSiSeVacia', () => {
    expect(keysOf(mergeIntoFolder([folder('f', ['A']), acc('B')], 'a:A', 'a:B', 'g', 'X'))).toEqual(['f:g[B,A]']);
  });

  it('mergeIntoFolder_carpetaSobreCarpeta_lanza', () => {
    expect(() => mergeIntoFolder([folder('f', ['A']), folder('g', ['B'])], 'f:f', 'f:g', 'h', 'X')).toThrow('"f:f"');
  });

  it('mergeIntoFolder_sobreSiMisma_lanza', () => {
    expect(() => mergeIntoFolder([acc('A')], 'a:A', 'a:A', 'f', 'X')).toThrow('"a:A"');
  });

  it('removeFromFolder_ultimaCuenta_laCarpetaDesaparece', () => {
    expect(keysOf(removeFromFolder([acc('A'), folder('f', ['B'])], 'f', 'B', 'a:A'))).toEqual(['a:B', 'a:A']);
  });

  it('removeFromFolder_quedaUna_laCarpetaSigue', () => {
    expect(keysOf(removeFromFolder([folder('f', ['A', 'B'])], 'f', 'A', null))).toEqual(['f:f[B]', 'a:A']);
  });

  it('removeFromFolder_cuentaDeOtraCarpeta_lanzaConElValor', () => {
    expect(() => removeFromFolder([folder('f', ['A'])], 'f', 'B', null)).toThrow('"B"');
  });

  it('renameFolder_recortaElNombre', () => {
    expect(renameFolder([folder('f', ['A'])], 'f', '  Trabajo ')).toEqual([folder('f', ['A'], 'Trabajo')]);
  });

  it('renameFolder_vacioOSoloEspacios_lanzaConElValor', () => {
    expect(() => renameFolder([folder('f', ['A'])], 'f', '')).toThrow('""');
    expect(() => renameFolder([folder('f', ['A'])], 'f', '   ')).toThrow('"   "');
  });

  it('renameFolder_masLargoQueElTope_lanza', () => {
    const name = 'x'.repeat(ACCOUNT_FOLDER_NAME_MAX + 1);
    expect(() => renameFolder([folder('f', ['A'])], 'f', name)).toThrow(name);
    expect(renameFolder([folder('f', ['A'])], 'f', 'x'.repeat(ACCOUNT_FOLDER_NAME_MAX))).toHaveLength(1);
  });

  it('dissolveFolder_cuentasEnSuSitioYOrden', () => {
    expect(keysOf(dissolveFolder([acc('A'), folder('f', ['C', 'B']), acc('D')], 'f'))).toEqual(['a:A', 'a:C', 'a:B', 'a:D']);
    expect(() => dissolveFolder([acc('A')], 'f')).toThrow('"f:f"');
  });
});

describe('defaultFolderName', () => {
  const label = (providerId: string): string => (providerId === 'claude' ? 'Claude' : 'Codex');

  it('defaultFolderName_mismoProveedor_nombreDelProveedor', () => {
    expect(defaultFolderName([{ providerId: 'claude' }, { providerId: 'claude' }], [], label, 'Cuentas')).toBe('Claude');
  });

  it('defaultFolderName_repetido_anadeNumero', () => {
    expect(defaultFolderName([{ providerId: 'claude' }], ['Claude', 'Claude 2'], label, 'Cuentas')).toBe('Claude 3');
  });

  it('defaultFolderName_proveedoresMezclados_textoPorDefecto', () => {
    expect(defaultFolderName([{ providerId: 'claude' }, { providerId: 'codex' }], [], label, 'Cuentas')).toBe('Cuentas');
    expect(defaultFolderName([], [], label, 'Cuentas')).toBe('Cuentas');
  });
});

describe('dropActionFor', () => {
  it('dropActionFor_cuentaEnCentroDeCuenta_merge', () => {
    expect(dropActionFor('a:A', 'a:B', 'merge', true)).toEqual({ kind: 'merge', targetKey: 'a:B' });
    expect(dropActionFor('a:A', 'f:F', 'merge', false)).toEqual({ kind: 'merge', targetKey: 'f:F' });
  });

  it('dropActionFor_carpetaEnCentroDeCuenta_move', () => {
    expect(dropActionFor('f:F', 'a:B', 'merge', true)).toEqual({ kind: 'move', targetKey: 'a:B', before: true });
    expect(dropActionFor('f:F', 'a:B', 'merge', false)).toEqual({ kind: 'move', targetKey: 'a:B', before: false });
  });

  it('dropActionFor_borde_move', () => {
    expect(dropActionFor('a:A', 'a:B', 'before', false)).toEqual({ kind: 'move', targetKey: 'a:B', before: true });
    expect(dropActionFor('a:A', 'a:B', 'after', true)).toEqual({ kind: 'move', targetKey: 'a:B', before: false });
  });

  it('dropActionFor_cuentaSobreSiMisma_nada', () => {
    expect(dropActionFor('a:A', 'a:A', 'merge', true)).toBeNull();
    expect(dropActionFor('f:F', 'f:F', 'before', true)).toBeNull();
  });
});

describe('layoutAfterDrop', () => {
  const newFolder = { folderId: 'N', nameFor: (ids: readonly string[]) => `Nueva ${ids.join('+')}` };
  const keys = ['a:A', 'f:F', 'a:D'];
  const layout = [acc('A'), folder('F', ['B', 'C']), acc('D')];

  it('layoutAfterDrop_cuentaEnCentroDeCuenta_carpetaNuevaConNombre', () => {
    // Act
    const result = layoutAfterDrop(layout, { keys, draggedKey: 'a:D', action: { kind: 'merge', targetKey: 'a:A' } }, newFolder);
    // Assert
    expect(keysOf(result)).toEqual(['f:N[A,D]', 'f:F[B,C]']);
    expect(result[0]).toMatchObject({ name: 'Nueva A+D' });
  });

  it('layoutAfterDrop_mosaicoEnUnHueco_saleAlFinal', () => {
    expect(keysOf(layoutAfterDrop(layout, { keys, draggedKey: 'a:B', action: null }, newFolder))).toEqual(['a:A', 'f:F[C]', 'a:D', 'a:B']);
  });

  it('layoutAfterDrop_mosaicoDelanteDeOtra_saleAEseSitio', () => {
    const action = { kind: 'move', targetKey: 'a:A', before: false } as const;
    expect(keysOf(layoutAfterDrop(layout, { keys, draggedKey: 'a:C', action }, newFolder))).toEqual(['a:A', 'a:C', 'f:F[B]', 'a:D']);
  });

  it('layoutAfterDrop_mosaicoEnCentroDeSuCarpeta_nada', () => {
    const action = { kind: 'merge', targetKey: 'f:F' } as const;
    expect(layoutAfterDrop(layout, { keys, draggedKey: 'a:B', action }, newFolder)).toBe(layout);
  });

  it('layoutAfterDrop_carpetaEnMerge_lanzaConLaClave', () => {
    const action = { kind: 'merge', targetKey: 'a:A' } as const;
    expect(() => layoutAfterDrop(layout, { keys, draggedKey: 'f:F', action }, newFolder)).toThrow('"f:F"');
  });
});

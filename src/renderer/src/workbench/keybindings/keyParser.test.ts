import { describe, expect, it } from 'vitest';
import { comboFromEvent, displayKeyCombo, displayKeyText, formatKeyCombo, isBareAlphanumeric, matchesKeyboardEvent, parseKeyCombo } from './keyParser';
import type { KeyEventLike } from './keyParser';

const NO_MODS: Omit<KeyEventLike, 'code'> = { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };

describe('parseKeyCombo', () => {
  it('combinacionSimple_devuelveCodeYSinModificadores', () => {
    expect(parseKeyCombo('N')).toEqual({ cmdOrCtrl: false, alt: false, shift: false, code: 'KeyN' });
  });

  it('combinacionConModificadores_respetaCadaFlag', () => {
    expect(parseKeyCombo('CmdOrCtrl+Shift+K')).toEqual({ cmdOrCtrl: true, alt: false, shift: true, code: 'KeyK' });
  });

  it('digitoSuelto_parseaComoDigitCode', () => {
    expect(parseKeyCombo('1')).toEqual({ cmdOrCtrl: false, alt: false, shift: false, code: 'Digit1' });
  });

  it('cadenaVacia_devuelveNull', () => {
    expect(parseKeyCombo('')).toBeNull();
    expect(parseKeyCombo('   ')).toBeNull();
  });

  it('modificadorDesconocido_devuelveNull', () => {
    expect(parseKeyCombo('Meta+N')).toBeNull();
  });

  it('modificadorDuplicado_devuelveNull', () => {
    expect(parseKeyCombo('Shift+Shift+N')).toBeNull();
  });

  it('teclaFinalDesconocida_devuelveNull', () => {
    expect(parseKeyCombo('CmdOrCtrl+MediaPlayPause')).toBeNull();
  });

  it('tokenVacioPorDoblePlus_devuelveNull', () => {
    expect(parseKeyCombo('CmdOrCtrl++N')).toBeNull();
  });
});

describe('formatKeyCombo', () => {
  it('comboCompleto_ordenaModificadoresFijo', () => {
    expect(formatKeyCombo({ cmdOrCtrl: true, alt: true, shift: true, code: 'KeyK' })).toBe('CmdOrCtrl+Alt+Shift+K');
  });

  it('sinModificadores_devuelveSoloLaTecla', () => {
    expect(formatKeyCombo({ cmdOrCtrl: false, alt: false, shift: false, code: 'Tab' })).toBe('Tab');
  });

  it('codeDesconocido_devuelveNull', () => {
    expect(formatKeyCombo({ cmdOrCtrl: false, alt: false, shift: false, code: 'ContextMenu' })).toBeNull();
  });

  it('roundTrip_parseoYFormatoConservanLaCombinacion', () => {
    const original = 'CmdOrCtrl+Shift+Tab';
    expect(formatKeyCombo(parseKeyCombo(original)!)).toBe(original);
  });
});

describe('matchesKeyboardEvent', () => {
  const combo = { cmdOrCtrl: true, alt: false, shift: false, code: 'KeyN' };

  it('eventoIdenticoEnWindows_devuelveTrue', () => {
    const event: KeyEventLike = { ...NO_MODS, code: 'KeyN', ctrlKey: true };
    expect(matchesKeyboardEvent(combo, event, false)).toBe(true);
  });

  it('eventoConCtrlEnMac_noCuentaComoCmdOrCtrl', () => {
    // En mac, CmdOrCtrl resuelve a metaKey; ctrlKey solo no basta.
    const event: KeyEventLike = { ...NO_MODS, code: 'KeyN', ctrlKey: true };
    expect(matchesKeyboardEvent(combo, event, true)).toBe(false);
  });

  it('eventoConMetaEnMac_cuentaComoCmdOrCtrl', () => {
    const event: KeyEventLike = { ...NO_MODS, code: 'KeyN', metaKey: true };
    expect(matchesKeyboardEvent(combo, event, true)).toBe(true);
  });

  it('modificadorExtraNoEsperado_devuelveFalse', () => {
    const event: KeyEventLike = { ...NO_MODS, code: 'KeyN', ctrlKey: true, shiftKey: true };
    expect(matchesKeyboardEvent(combo, event, false)).toBe(false);
  });

  it('codeDistinto_devuelveFalse', () => {
    const event: KeyEventLike = { ...NO_MODS, code: 'KeyM', ctrlKey: true };
    expect(matchesKeyboardEvent(combo, event, false)).toBe(false);
  });
});

describe('comboFromEvent', () => {
  it('eventoSoportado_construyeCombo', () => {
    const event: KeyEventLike = { ...NO_MODS, code: 'BracketLeft', shiftKey: true };
    expect(comboFromEvent(event, false)).toEqual({ cmdOrCtrl: false, alt: false, shift: true, code: 'BracketLeft' });
  });

  it('codeNoSoportado_devuelveNull', () => {
    const event: KeyEventLike = { ...NO_MODS, code: 'MediaPlayPause' };
    expect(comboFromEvent(event, false)).toBeNull();
  });
});

describe('displayKeyCombo', () => {
  it('windows_usaEtiquetaCtrl', () => {
    expect(displayKeyCombo({ cmdOrCtrl: true, alt: false, shift: false, code: 'KeyB' }, false)).toBe('Ctrl+B');
  });

  it('mac_usaSimboloCmdPegadoALaTecla', () => {
    expect(displayKeyCombo({ cmdOrCtrl: true, alt: false, shift: false, code: 'KeyB' }, true)).toBe('⌘B');
  });

  // Todas las combinaciones de modificadores sobre una tecla: en macOS el orden del sistema (⌥ ⇧ ⌘, el ⌃ no existe en
  // Mage) y la tecla pegada; en Windows y Linux, nombres unidos por «+» en el orden Ctrl, Alt, Shift.
  const MODIFIER_CASES: readonly { cmdOrCtrl: boolean; alt: boolean; shift: boolean; mac: string; other: string }[] = [
    { cmdOrCtrl: false, alt: false, shift: false, mac: 'K', other: 'K' },
    { cmdOrCtrl: true, alt: false, shift: false, mac: '⌘K', other: 'Ctrl+K' },
    { cmdOrCtrl: false, alt: true, shift: false, mac: '⌥K', other: 'Alt+K' },
    { cmdOrCtrl: false, alt: false, shift: true, mac: '⇧K', other: 'Shift+K' },
    { cmdOrCtrl: true, alt: true, shift: false, mac: '⌥⌘K', other: 'Ctrl+Alt+K' },
    { cmdOrCtrl: true, alt: false, shift: true, mac: '⇧⌘K', other: 'Ctrl+Shift+K' },
    { cmdOrCtrl: false, alt: true, shift: true, mac: '⌥⇧K', other: 'Alt+Shift+K' },
    { cmdOrCtrl: true, alt: true, shift: true, mac: '⌥⇧⌘K', other: 'Ctrl+Alt+Shift+K' },
  ];

  it.each(MODIFIER_CASES)('mac_modificadores_$mac', ({ cmdOrCtrl, alt, shift, mac }) => {
    expect(displayKeyCombo({ cmdOrCtrl, alt, shift, code: 'KeyK' }, true)).toBe(mac);
  });

  it.each(MODIFIER_CASES)('windowsYLinux_modificadores_$other', ({ cmdOrCtrl, alt, shift, other }) => {
    expect(displayKeyCombo({ cmdOrCtrl, alt, shift, code: 'KeyK' }, false)).toBe(other);
  });

  // Los atajos por defecto de Mage tal como se escriben en cada sistema (teclas con nombre, de puntuación y de función).
  const DEFAULT_CASES: readonly (readonly [string, string, string])[] = [
    ['CmdOrCtrl+N', '⌘N', 'Ctrl+N'],
    ['CmdOrCtrl+Shift+N', '⇧⌘N', 'Ctrl+Shift+N'],
    ['CmdOrCtrl+Shift+T', '⇧⌘T', 'Ctrl+Shift+T'],
    ['CmdOrCtrl+Shift+M', '⇧⌘M', 'Ctrl+Shift+M'],
    ['CmdOrCtrl+Shift+Tab', '⇧⌘Tab', 'Ctrl+Shift+Tab'],
    ['CmdOrCtrl+Enter', '⌘Enter', 'Ctrl+Enter'],
    ['CmdOrCtrl+,', '⌘,', 'Ctrl+,'],
    ['CmdOrCtrl+Shift+F12', '⇧⌘F12', 'Ctrl+Shift+F12'],
    ['Shift+Tab', '⇧Tab', 'Shift+Tab'],
    ['Enter', 'Enter', 'Enter'],
    ['Escape', 'Escape', 'Escape'],
  ];

  it.each(DEFAULT_CASES)('defecto_%s_seEscribeComoSuSistema', (keys, mac, other) => {
    const combo = parseKeyCombo(keys)!;

    expect(displayKeyCombo(combo, true)).toBe(mac);
    expect(displayKeyCombo(combo, false)).toBe(other);
  });
});

describe('displayKeyText', () => {
  it('displayKeyText_cmdOrCtrlEnWindowsOLinux_escribeCtrl', () => {
    expect(displayKeyText('CmdOrCtrl+N', false)).toBe('Ctrl+N');
  });

  it('displayKeyText_cmdOrCtrlEnMac_escribeElSimboloDeCmd', () => {
    expect(displayKeyText('CmdOrCtrl+N', true)).toBe('⌘N');
  });

  it('displayKeyText_todosLosModificadores_sigueElOrdenYLaPlataforma', () => {
    expect(displayKeyText('CmdOrCtrl+Alt+Shift+K', false)).toBe('Ctrl+Alt+Shift+K');
    expect(displayKeyText('CmdOrCtrl+Alt+Shift+K', true)).toBe('⌥⇧⌘K');
  });

  it('displayKeyText_sinModificador_enseñaLaTeclaTalCual', () => {
    expect(displayKeyText('Escape', false)).toBe('Escape');
  });

  it('displayKeyText_textoQueNoEsUnaCombinacion_loDevuelveSinTocar', () => {
    expect(displayKeyText('Basura++', false)).toBe('Basura++');
    expect(displayKeyText('', true)).toBe('');
  });
});

describe('isBareAlphanumeric', () => {
  it('letraSinModificador_devuelveTrue', () => {
    expect(isBareAlphanumeric({ cmdOrCtrl: false, alt: false, shift: false, code: 'KeyA' })).toBe(true);
  });

  it('digitoSinModificador_devuelveTrue', () => {
    expect(isBareAlphanumeric({ cmdOrCtrl: false, alt: false, shift: false, code: 'Digit1' })).toBe(true);
  });

  it('letraConModificador_devuelveFalse', () => {
    expect(isBareAlphanumeric({ cmdOrCtrl: true, alt: false, shift: false, code: 'KeyA' })).toBe(false);
  });

  it('teclaNoAlfanumericaSinModificador_devuelveFalse', () => {
    expect(isBareAlphanumeric({ cmdOrCtrl: false, alt: false, shift: false, code: 'Tab' })).toBe(false);
    expect(isBareAlphanumeric({ cmdOrCtrl: false, alt: false, shift: false, code: 'Escape' })).toBe(false);
  });
});

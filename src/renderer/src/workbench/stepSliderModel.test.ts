import { describe, expect, it } from 'vitest';
import { PERMISSION_MODES } from '@shared/ipc';
import {
  CODEX_DEFAULT_PROFILE,
  agyPermissionStepsFor,
  defaultModeOf,
  permissionModeDescriptionFor,
  effectiveCodexMode,
  hasPermissionModes,
  permissionCycleForProvider,
  codexPermissionSteps,
  permissionCycleFor,
  permissionStepsFor,
  defaultPermissionSteps,
  effortSteps,
  permissionModeLabel,
  permissionSteps,
  stepIndexOf,
  stepFraction,
  stepSliderAnchor,
  stepSliderPlacement,
  stepValueAt,
} from './stepSliderModel';

describe('effortSteps', () => {
  it('effortSteps_porDefecto_autoALaIzquierdaYCincoNiveles', () => {
    const steps = effortSteps();

    expect(steps.map((step) => step.value)).toEqual(['', 'low', 'medium', 'high', 'xhigh', 'max']);
    expect(steps[0]?.label).toBe('Auto');
  });

  it('effortSteps_proveedorConTresNiveles_soloEsosMasAuto', () => {
    expect(effortSteps(['low', 'medium', 'high']).map((step) => step.value)).toEqual(['', 'low', 'medium', 'high']);
  });

  it('effortSteps_nivelDesconocido_usaElValorComoEtiqueta', () => {
    expect(effortSteps(['turbo']).at(-1)).toEqual({ value: 'turbo', label: 'turbo' });
  });
});

describe('permissionSteps', () => {
  it('permissionSteps_orden_planManualAceptarAutoOmitir', () => {
    expect(permissionSteps.map((step) => step.label)).toEqual(['Plan', 'Manual', 'Aceptar ediciones', 'Auto', 'Omitir permisos']);
  });

  it('permissionSteps_cubreExactamenteLosModosDelCiclo', () => {
    expect([...permissionSteps.map((step) => step.value)].sort()).toEqual([...PERMISSION_MODES].sort());
  });

  it('defaultPermissionSteps_ofreceLosCincoModosTrasDeLaCuenta', () => {
    expect(defaultPermissionSteps.map((step) => step.value)).toEqual(['', 'plan', 'default', 'acceptEdits', 'auto', 'bypassPermissions']);
  });
});

describe('stepIndexOf / stepValueAt', () => {
  it('stepIndexOf_valorPresente_devuelveSuPosicion', () => {
    expect(stepIndexOf(permissionSteps, 'acceptEdits')).toBe(2);
  });

  it('stepIndexOf_modoDesconocido_devuelveMenosUno', () => {
    expect(stepIndexOf(permissionSteps, 'dontAsk')).toBe(-1);
  });

  it('stepValueAt_posicionValida_devuelveElValor', () => {
    expect(stepValueAt(permissionSteps, 4)).toBe('bypassPermissions');
    expect(stepValueAt(effortSteps(), 0)).toBe('');
  });

  it('stepValueAt_fueraDeRango_lanzaConLaPosicion', () => {
    expect(() => stepValueAt(permissionSteps, 5)).toThrow(/5/);
    expect(() => stepValueAt(permissionSteps, -1)).toThrow(/-1/);
  });
});

describe('permissionModeLabel', () => {
  it('permissionModeLabel_modoConocido_devuelveSuEtiqueta', () => {
    expect(permissionModeLabel('default')).toBe('Manual');
  });

  it('permissionModeLabel_modoDesconocido_devuelveElNombreCrudo', () => {
    expect(permissionModeLabel('dontAsk')).toBe('dontAsk');
  });
});

describe('stepSliderAnchor', () => {
  it('stepSliderAnchor_cabeDebajo_anclaPorTopBajoElChip', () => {
    expect(stepSliderAnchor({ top: 100, bottom: 120 }, 150, 900, 4)).toEqual({ top: 124 });
  });

  it('stepSliderAnchor_chipAlFondo_anclaPorBottomEncimaDelChip', () => {
    expect(stepSliderAnchor({ top: 820, bottom: 840 }, 150, 900, 4)).toEqual({ bottom: 84 });
  });

  it('stepSliderAnchor_justoEnElLimite_vaDebajo', () => {
    expect(stepSliderAnchor({ top: 726, bottom: 746 }, 150, 900, 4)).toEqual({ top: 750 });
  });
});

describe('stepSliderPlacement', () => {
  const viewport = { width: 1400, height: 900 };

  it('stepSliderPlacement_chipAbajo_seAbreEncimaAlineadoASuIzquierda', () => {
    const placement = stepSliderPlacement({ top: 820, bottom: 840, left: 708 }, viewport);

    expect(placement).toEqual({ left: 708, anchor: { bottom: 84 } });
  });

  it('stepSliderPlacement_chipArriba_seAbreDebajo', () => {
    const placement = stepSliderPlacement({ top: 10, bottom: 30, left: 100 }, viewport);

    expect(placement.anchor).toEqual({ top: 34 });
  });

  it('stepSliderPlacement_chipPegadoALaDerecha_noSeSaleDeLaVentana', () => {
    const placement = stepSliderPlacement({ top: 10, bottom: 30, left: 1350 }, viewport);

    expect(placement.left).toBe(1400 - 264 - 8);
  });

  it('stepSliderPlacement_chipFueraPorLaIzquierda_respetaElMargen', () => {
    const placement = stepSliderPlacement({ top: 10, bottom: 30, left: -40 }, viewport);

    expect(placement.left).toBe(8);
  });
});

describe('stepFraction', () => {
  it('stepFraction_extremosYMitad_repartenElRecorrido', () => {
    expect([0, 2, 4].map((index) => stepFraction(index, 5))).toEqual([0, 0.5, 1]);
  });

  it('stepFraction_valorFueraDeLosPasos_quedaALaIzquierda', () => {
    expect(stepFraction(-1, 5)).toBe(0);
  });

  it('stepFraction_unSoloPasoOCero_noDivideEntreCero', () => {
    expect(stepFraction(0, 1)).toBe(0);
    expect(stepFraction(0, 0)).toBe(0);
  });

  it('stepFraction_indicePasadoDelFinal_seQuedaEnElExtremo', () => {
    expect(stepFraction(9, 5)).toBe(1);
  });
});

describe('modos leídos del CLI', () => {
  // Lista de claude 2.1.286 ya normalizada en main (manual -> default, sin dontAsk).
  const CLAUDE = ['acceptEdits', 'auto', 'bypassPermissions', 'default', 'plan'];

  it('permissionStepsFor_sinRespuesta_laListaFijaDeMage', () => {
    expect(permissionStepsFor(null)).toBe(permissionSteps);
  });

  it('permissionStepsFor_listaMedida_laEscalaDeSiempre', () => {
    expect(permissionStepsFor(CLAUDE).map((step) => step.value)).toEqual(['plan', 'default', 'acceptEdits', 'auto', 'bypassPermissions']);
  });

  it('permissionStepsFor_modoNuevoDelCli_apareceAlFinalConSuNombre', () => {
    const steps = permissionStepsFor([...CLAUDE, 'review']);

    expect(steps.at(-1)).toEqual({ value: 'review', label: 'review' });
  });

  it('permissionStepsFor_modoQueElCliQuita_desaparece', () => {
    expect(permissionStepsFor(['default', 'plan']).map((step) => step.value)).toEqual(['plan', 'default']);
  });

  it('permissionCycleFor_conModoNuevo_ordenHistoricoYElNuevoDetras', () => {
    expect(permissionCycleFor([...CLAUDE, 'review'])).toEqual(['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions', 'review']);
  });

  // Los tres modos de Codex 0.164.0 (sus presets Read Only, Default y Full Access, con su explicación): Full Access es
  // acceso total SIN aprobaciones. Nada de modos que Codex no tiene.
  it('codexPermissionSteps_perfilesMedidos_losTresModosDeCodexConSuNombreYExplicacion', () => {
    const steps = codexPermissionSteps([':read-only', ':workspace', ':danger-full-access']);

    expect(steps.map((step) => step.value)).toEqual([':read-only', ':workspace', ':danger-full-access|never']);
    expect(steps.map((step) => step.label)).toEqual(['Solo lectura', 'Predeterminado', 'Acceso total']);
    expect(steps.map((step) => step.description)).toEqual([
      'Codex puede leer los ficheros de la carpeta de trabajo. Pide aprobación para editar ficheros o acceder a internet.',
      'Codex puede leer y editar los ficheros de la carpeta de trabajo y ejecutar comandos. Pide aprobación para acceder a internet o editar otros ficheros.',
      'Codex puede editar ficheros fuera de esta carpeta y acceder a internet sin pedir aprobación. Úsalo con cuidado.',
    ]);
    expect(codexPermissionSteps(null)).toEqual([]);
  });

  it('codexPermissionSteps_perfilPropio_conSuNombreCrudo', () => {
    expect(codexPermissionSteps([':read-only', 'mi-perfil']).map((step) => step.label)).toEqual(['Solo lectura', 'mi-perfil']);
  });

  // Un modo de antes que no es de Codex (`:workspace|never`) se enseña crudo: Mage no le inventa nombre.
  it('permissionModeLabel_modoDeCodexQueNoExiste_nombreCrudo', () => {
    expect(permissionModeLabel(':workspace|never')).toBe(':workspace|never');
  });
});

describe('modos con el nombre y la explicación de cada proveedor', () => {
  it('permissionSteps_claude_cadaModoConSuExplicacion', () => {
    expect(permissionSteps.every((step) => typeof step.description === 'string' && step.description.length > 0)).toBe(true);
  });

  // Los de agy 1.5.24 (`session/new`): Default, Accept edits, Auto y Plan, con su descripción, en castellano.
  it('agyPermissionStepsFor_sinSaberlos_losCuatroDeAgyConSuNombre', () => {
    const steps = agyPermissionStepsFor(null);

    expect(steps.map((step) => step.value)).toEqual(['plan', 'default', 'acceptEdits', 'auto']);
    expect(steps.map((step) => step.label)).toEqual(['Plan', 'Predeterminado', 'Aceptar ediciones', 'Auto']);
    expect(steps.find((step) => step.value === 'default')?.description).toBe('Pregunta antes de editar y de ejecutar comandos, según tus reglas de permisos.');
  });

  it('agyPermissionStepsFor_sinAuto_noLoOfrece', () => {
    expect(agyPermissionStepsFor(['default', 'acceptEdits', 'plan']).map((step) => step.value)).toEqual(['plan', 'default', 'acceptEdits']);
  });

  // Mismo id, distinto significado: `auto` de agy no es el de Claude.
  it('permissionModeDescriptionFor_autoDeAgyYDeClaude_distintos', () => {
    expect(permissionModeDescriptionFor('agy', 'auto')).not.toBe(permissionModeDescriptionFor('claude', 'auto'));
    expect(permissionModeDescriptionFor('codex', ':read-only')).toMatch(/^Codex puede leer/);
    expect(permissionModeDescriptionFor('claude', 'dontAsk')).toBeNull();
  });
});

describe('modos por proveedor', () => {
  it('hasPermissionModes_claudeCodexAgyYRuntime_siOtroNo', () => {
    expect(['claude', 'codex', 'custom:ollama', 'agy', 'otro'].map(hasPermissionModes)).toEqual([true, true, true, true, false]);
  });

  it('permissionCycleForProvider_runtime_losCincoAunqueElCliDigaOtraCosa', () => {
    expect(permissionCycleForProvider('custom:lm', ['default', 'plan'])).toEqual(PERMISSION_MODES);
  });

  it('permissionCycleForProvider_claudeSigueAlCli', () => {
    expect(permissionCycleForProvider('claude', ['default', 'plan'])).toEqual(['default', 'plan']);
  });

  it('permissionCycleForProvider_agy_cyclesFourModes', () => {
    expect(permissionCycleForProvider('agy', null)).toEqual(['plan', 'default', 'acceptEdits', 'auto']);
    expect(permissionCycleForProvider('agy', ['default'])).toEqual(['plan', 'default', 'acceptEdits', 'auto']);
  });

  it('defaultModeOf_agy_isDefault', () => {
    expect(defaultModeOf('agy')).toBe('default');
    expect(defaultModeOf('claude')).toBe('default');
  });
});

describe('effectiveCodexMode', () => {
  it.each([undefined, ''])('effectiveCodexMode_sinModo_%s_esSoloLectura', (mode) => {
    expect(effectiveCodexMode(mode)).toBe(CODEX_DEFAULT_PROFILE);
    expect(CODEX_DEFAULT_PROFILE).toBe(':read-only');
  });

  it('effectiveCodexMode_modoElegido_loRespeta', () => {
    expect(effectiveCodexMode(':workspace')).toBe(':workspace');
  });
});

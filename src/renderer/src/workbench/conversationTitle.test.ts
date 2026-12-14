import { describe, expect, it } from 'vitest';
import { deriveTitleFromPrompt, displayTitle, isSlashCommandText, latestCliTitle, renamedTitleFrom, typedRenameTitle } from './conversationTitle';
import { composeQuotedMessage } from './quotedMessage';
import type { DraftQuote } from './types';
import { createTranslator } from '@shared/i18n/translator';
import { scheduledTaskMessage, sessionResultMessage } from '@shared/systemWrappers';
import { makeEntry } from '@testing/transcriptEntry';

describe('deriveTitleFromPrompt con citas', () => {
  const cited = (text: string, reply = ''): DraftQuote => ({ id: 'q', text, reply, from: 'assistant' });

  it('deriveTitleFromPrompt_textWithQuotes_firstLineOfText', () => {
    expect(deriveTitleFromPrompt(composeQuotedMessage('explícame esto\nsegunda línea', [cited('lo citado', 'ok')]))).toBe('explícame esto');
  });

  it('deriveTitleFromPrompt_onlyQuotesWithReply_reply', () => {
    expect(deriveTitleFromPrompt(composeQuotedMessage('', [cited('lo citado', 'por qué falla')]))).toBe('por qué falla');
  });

  it('deriveTitleFromPrompt_onlyQuoteNoReply_quoteText', () => {
    expect(deriveTitleFromPrompt(composeQuotedMessage('', [cited('lo citado\notra línea')]))).toBe('lo citado');
  });
});

describe('deriveTitleFromPrompt tarea programada', () => {
  it('deriveTitleFromPrompt_tareaProgramada_suNombre', () => {
    expect(deriveTitleFromPrompt(scheduledTaskMessage({ name: 'Informe diario', text: 'Haz el informe' }))).toBe('Informe diario');
  });

  it('deriveTitleFromPrompt_respuestaDeSubsesion_sinTituloNiEtiquetaCruda', () => {
    expect(deriveTitleFromPrompt(sessionResultMessage({ title: 'Hija', conversationId: 'c1', text: 'hecho' }))).toBe('');
  });
});

describe('deriveTitleFromPrompt', () => {
  it('promptCorto_devuelveElTextoTalCual', () => {
    expect(deriveTitleFromPrompt('Arregla el bug del login')).toBe('Arregla el bug del login');
  });

  it('promptVacio_devuelveTituloVacio', () => {
    expect(deriveTitleFromPrompt('   ')).toBe('');
    expect(deriveTitleFromPrompt('')).toBe('');
  });

  it('promptMultilinea_usaLaPrimeraLineaNoVacia', () => {
    expect(deriveTitleFromPrompt('\n\n  Primera real \nSegunda')).toBe('Primera real');
  });

  it('promptMuyLargo_recortaConPuntosSuspensivos', () => {
    const long = 'x'.repeat(80);

    const title = deriveTitleFromPrompt(long);

    expect(title.length).toBe(60); // 59 chars + '…'
    expect(title.endsWith('…')).toBe(true);
  });
});

describe('displayTitle', () => {
  const translate = createTranslator('es');

  it('displayTitle_vacio_tabsUntitledEnCastellano', () => {
    expect(displayTitle('', translate)).toBe('Nuevo chat');
  });

  it('displayTitle_marcadorAntiguo_tabsUntitled', () => {
    expect(displayTitle('Nueva conversación', translate)).toBe('Nuevo chat');
  });

  it('displayTitle_tituloReal_igual', () => {
    expect(displayTitle('Refactor del parser', translate)).toBe('Refactor del parser');
  });
});

describe('latestCliTitle', () => {
  const titleEntry = (customTitle: unknown, index: number) => makeEntry({ kind: 'custom-title', raw: { type: 'custom-title', customTitle }, index });
  const aiEntry = (aiTitle: unknown, index: number) => makeEntry({ kind: 'ai-title', raw: { type: 'ai-title', aiTitle }, index });

  it('latestCliTitle_sinEntradas_null', () => {
    expect(latestCliTitle([])).toBeNull();
  });

  it('latestCliTitle_varias_ultima', () => {
    const entries = [titleEntry('Viejo', 0), makeEntry({ kind: 'user', raw: {}, index: 1 }), titleEntry('Nuevo', 2)];

    expect(latestCliTitle(entries)).toBe('Nuevo');
  });

  it('latestCliTitle_ultimaVaciaOMalFormada_usaLaAnterior', () => {
    expect(latestCliTitle([titleEntry('Bueno', 0), titleEntry('  ', 1), titleEntry(42, 2)])).toBe('Bueno');
  });

  it('latestCliTitle_customYAi_ganaElCustomAunqueElAiSeaPosterior', () => {
    expect(latestCliTitle([titleEntry('Del usuario', 0), aiEntry('Generado', 1)])).toBe('Del usuario');
  });

  it('latestCliTitle_soloAi_usaElUltimoAi', () => {
    expect(latestCliTitle([aiEntry('Primero', 0), makeEntry({ kind: 'user', raw: {}, index: 1 }), aiEntry('Segundo', 2), aiEntry(7, 3)])).toBe('Segundo');
  });
});

describe('isSlashCommandText', () => {
  it('isSlashCommandText_comandoConYSinArgs_true', () => {
    expect(isSlashCommandText('/context')).toBe(true);
    expect(isSlashCommandText('  /rename Mi nombre ')).toBe(true);
    expect(isSlashCommandText('/mis-skills:utilidades algo')).toBe(true);
  });

  it('isSlashCommandText_rutaOTextoNormal_false', () => {
    expect(isSlashCommandText('/src/app.ts falla')).toBe(false);
    expect(isSlashCommandText('mira /context')).toBe(false);
    expect(isSlashCommandText('/')).toBe(false);
    expect(isSlashCommandText('')).toBe(false);
  });
});

describe('renamedTitleFrom', () => {
  it('renamedTitleFrom_salidaMedida_usaElNombreDeLaSalida', () => {
    expect(renamedTitleFrom({ args: 'x', text: 'Session renamed to: probe-2' })).toBe('probe-2');
  });

  it('renamedTitleFrom_sinSalida_usaLosArgs', () => {
    expect(renamedTitleFrom({ args: '  Nombre ', text: '' })).toBe('Nombre');
  });

  it('renamedTitleFrom_salidaDeError_null', () => {
    expect(renamedTitleFrom({ args: 'x', text: 'Name too long' })).toBeNull();
    expect(renamedTitleFrom({ args: '', text: '' })).toBeNull();
  });
});

describe('typedRenameTitle', () => {
  it('typedRenameTitle_conNombre_devuelveElNombre', () => {
    expect(typedRenameTitle('/rename prueba')).toBe('prueba');
  });

  it('typedRenameTitle_conEspacios_recorta', () => {
    expect(typedRenameTitle('  /rename   mi nombre  ')).toBe('mi nombre');
  });

  it.each(['/rename', '/rename   ', ''])('typedRenameTitle_sinNombre_%j_null', (text) => {
    expect(typedRenameTitle(text)).toBeNull();
  });

  it.each(['/renamex foo', '/compact', 'hola /rename x'])('typedRenameTitle_noEsRename_%j_null', (text) => {
    expect(typedRenameTitle(text)).toBeNull();
  });

  it('typedRenameTitle_variasLineas_null', () => {
    expect(typedRenameTitle('/rename a\nb')).toBeNull();
  });
});

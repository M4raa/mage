import { describe, expect, it } from 'vitest';
import type { MentionCandidate } from '@shared/mentions';
import type { CreatedFile } from './createdFilesView';
import type { MentionResolution } from '@shared/mentions';
import { addMention, applyResolution, failedMentions, conversationMatches, insertMention, mentionQueryAt, mentionRows, mentionTokenSpan, reconcileMentions, removeMentionToken, restoreMentions } from './mentionDraft';

describe('mentionTokenSpan', () => {
  it('mentionTokenSpan_tokenCompleto_daDesdeElArrobaHastaSuFinal', () => {
    expect(mentionTokenSpan('lee @src/a.ts ya', 'src/a.ts')).toEqual({ from: 4, to: 13 });
  });
  it('mentionTokenSpan_prefijoDeOtroToken_null', () => expect(mentionTokenSpan('lee @src/ab.ts', 'src/a')).toBeNull());
  it('mentionTokenSpan_sinToken_null', () => expect(mentionTokenSpan('nada', 'src/a.ts')).toBeNull());
});

const candidate = (relPath: string): MentionCandidate => ({ relPath, absPath: `/p/${relPath}`, kind: 'text', bytes: 1 });
const created = (path: string, failed = false): CreatedFile => ({ path, name: path, dir: '', blockId: 'b', failed });

describe('mentionQueryAt', () => {
  it('mentionQueryAt_atStart_returnsQuery', () => expect(mentionQueryAt('@no', 3)).toEqual({ start: 0, query: 'no' }));
  it('mentionQueryAt_afterSpace_returnsQuery', () => expect(mentionQueryAt('mira @src/a', 11)).toEqual({ start: 5, query: 'src/a' }));
  it('mentionQueryAt_emailLike_null', () => expect(mentionQueryAt('a@b', 3)).toBeNull());
  it('mentionQueryAt_spaceAfterAt_null', () => expect(mentionQueryAt('@a b', 4)).toBeNull());
  it('mentionQueryAt_emptyQuery_returnsEmpty', () => expect(mentionQueryAt('hola @', 6)).toEqual({ start: 5, query: '' }));
  it('mentionQueryAt_cursorBeforeAt_null', () => expect(mentionQueryAt('hola @x', 3)).toBeNull());
});

describe('insertMention', () => {
  it('insertMention_replacesQueryAddsSpace', () => {
    const result = insertMention('mira @not ya', { start: 5, query: 'not' }, 'notas.md');

    expect(result).toEqual({ text: 'mira @notas.md  ya', cursor: 15 });
  });
});

describe('reconcileMentions', () => {
  it('reconcileMentions_tokenRemoved_dropsMention', () => {
    expect(reconcileMentions('hola', [candidate('a.md')])).toEqual([]);
  });

  it('reconcileMentions_unchanged_sameReference', () => {
    const mentions = [candidate('a.md')];

    expect(reconcileMentions('ve @a.md ', mentions)).toBe(mentions);
  });

  it('reconcileMentions_prefixOfOtherPath_notConfused', () => {
    expect(reconcileMentions('@src/ab ', [candidate('src/a')])).toEqual([]);
  });
});

describe('restoreMentions', () => {
  it('restoreMentions_tokenVueltoTrasDeshacer_reponeLaFicha', () => {
    const known = [candidate('a.md'), candidate('b.md')];

    const restored = restoreMentions('ve @b.md y @a.md', [candidate('a.md')], known);

    expect(restored.map((m) => m.relPath)).toEqual(['b.md', 'a.md']);
  });

  it('restoreMentions_tokenAusente_noReponeNada', () => {
    expect(restoreMentions('nada', [], [candidate('a.md')])).toEqual([]);
  });

  it('restoreMentions_menciónYaPresente_noDuplica', () => {
    const restored = restoreMentions('ve @a.md', [candidate('a.md')], [candidate('a.md'), candidate('a.md')]);

    expect(restored).toHaveLength(1);
  });

  it('restoreMentions_conocidaRepetida_soloVuelveUnaVez', () => {
    expect(restoreMentions('ve @a.md', [], [candidate('a.md'), candidate('a.md')])).toHaveLength(1);
  });

  it('restoreMentions_conocidasVacias_devuelveLasMismas', () => {
    const mentions = [candidate('a.md')];

    expect(restoreMentions('ve @a.md', mentions, [])).toBe(mentions);
  });
});

describe('removeMentionToken', () => {
  it('removeMentionToken_removesTrailingSpace', () => expect(removeMentionToken('ve @a.md hoy', 'a.md')).toBe('ve hoy'));
  it('removeMentionToken_absent_unchanged', () => expect(removeMentionToken('ve hoy', 'a.md')).toBe('ve hoy'));
});

describe('addMention', () => {
  it('addMention_duplicate_ignored', () => {
    const mentions = [candidate('a.md')];

    expect(addMention(mentions, candidate('a.md'))).toBe(mentions);
  });

  it('addMention_new_appended', () => expect(addMention([], candidate('a.md'))).toHaveLength(1));
});

describe('conversationMatches', () => {
  it('conversationMatches_insideCwdOnly', () => {
    const files = [created('/w/p/a.md'), created('/w/otro/b.md'), created('/w/p/src/c.ts')];

    expect(conversationMatches(files, '/w/p', '', 5)).toEqual(['a.md', 'src/c.ts']);
  });

  it('conversationMatches_windowsCaseInsensitive', () => {
    expect(conversationMatches([created('c:\\Work\\Proj\\Notas.md')], 'C:\\work\\proj', 'not', 5)).toEqual(['Notas.md']);
  });

  it('conversationMatches_failedSkipped', () => {
    expect(conversationMatches([created('/w/p/a.md', true)], '/w/p', '', 5)).toEqual([]);
  });

  it('conversationMatches_siblingFolderSamePrefix_excluded', () => {
    expect(conversationMatches([created('/w/p2/a.md')], '/w/p', '', 5)).toEqual([]);
  });
});

describe('mentionRows', () => {
  it('mentionRows_conversationFirstThenFilesWithoutRepeats', () => {
    const rows = mentionRows(['b.md'], [candidate('a.md'), candidate('b.md')]);

    expect(rows.map((row) => `${row.section}:${row.relPath}`)).toEqual(['conversation:b.md', 'files:a.md']);
  });

  it('mentionRows_conversationFileNotInIndex_candidateNull', () => {
    expect(mentionRows(['x.md'], [])[0]?.candidate).toBeNull();
  });

  it('mentionRows_conversationFileInIndex_reusesCandidate', () => {
    const indexed = candidate('b.md');

    expect(mentionRows(['b.md'], [indexed])[0]?.candidate).toBe(indexed);
  });
});

const resolution = (
  outcomes: MentionResolution['outcomes'],
  text = '',
  attachments: MentionResolution['attachments'] = [],
  documents: MentionResolution['documents'] = [],
): MentionResolution => ({ text, attachments, documents, outcomes });

describe('failedMentions', () => {
  it('failedMentions_missingAndOutside_listed', () => {
    const failed = failedMentions(resolution([
      { relPath: 'a.md', outcome: 'missing', kind: null },
      { relPath: 'b.md', outcome: 'outsideFolder', kind: null },
      { relPath: 'c.md', outcome: 'inline', kind: 'text' },
    ]));

    expect([...failed]).toEqual([['a.md', 'missing'], ['b.md', 'outsideFolder']]);
  });

  it('failedMentions_allResolved_empty', () => {
    expect(failedMentions(resolution([{ relPath: 'c.md', outcome: 'pathOnly', kind: 'binary' }])).size).toBe(0);
  });
});

describe('applyResolution', () => {
  it('applyResolution_appendsTextAndAttachments', () => {
    const own = { mediaType: 'image/png' as const, data: 'AAAA' };
    const extra = { mediaType: 'image/webp' as const, data: 'BBBB' };

    const result = applyResolution({ text: 'mira @a.md', attachments: [own], documents: [] }, resolution([], ' BLOQUE', [extra]));

    expect(result).toEqual({ text: 'mira @a.md BLOQUE', attachments: [own, extra], documents: [] });
  });

  it('applyResolution_conDocumentos_losAñadeAlFinalSinTocarLosAdjuntos', () => {
    const before = { path: '/p/previo.docx', name: 'previo.docx' };
    const mentioned = { path: '/p/a.pdf', name: 'a.pdf' };

    const result = applyResolution({ text: 'mira', attachments: [], documents: [before] }, resolution([], '', [], [mentioned]));

    expect(result.documents).toEqual([before, mentioned]);
    expect(result.attachments).toEqual([]);
  });

  it('applyResolution_juntaDocumentsDeMencionesYFichas', () => {
    const fichas = [{ path: '/f/uno.pdf', name: 'uno.pdf' }, { path: '/f/dos.docx', name: 'dos.docx' }];
    const menciones = [{ path: '/p/tres.pdf', name: 'tres.pdf' }, { path: '/p/cuatro.xlsx', name: 'cuatro.xlsx' }];

    const result = applyResolution({ text: 'mira', attachments: [], documents: fichas }, resolution([], '', [], menciones));

    expect(result.documents.map((document) => document.name)).toEqual(['uno.pdf', 'dos.docx', 'tres.pdf', 'cuatro.xlsx']);
  });
});

import { describe, expect, it } from 'vitest';
import type { MentionCandidate } from '@shared/mentions';
import { replaceByPath } from './usePath';
import type { DraftDocument, PendingAttachment, PromptDraft } from './types';

const image = (sourcePath: string | null): PendingAttachment => ({ attachment: { mediaType: 'image/png', data: 'AAAA' }, byteLength: 3, sourcePath });
const mention = (relPath: string): MentionCandidate => ({ relPath, absPath: `/work/${relPath}`, kind: 'text', bytes: 10 });
const documentFile = (path: string): DraftDocument => ({ path, name: path.slice(path.lastIndexOf('/') + 1), bytes: 10, kind: 'pdf' });
const draftOf = (parts: Partial<PromptDraft>): PromptDraft => ({ text: '', attachments: [], mentions: [], documents: [], ...parts });
const at = (value: string, position: number): { value: string; selectionStart: number; selectionEnd: number } => ({ value, selectionStart: position, selectionEnd: position });

describe('usePath', () => {
  it('usePath_imagenConToken_quitaYRenumeraYPoneRuta', () => {
    const draft = draftOf({ text: 'mira [Imagen 1] y [Imagen 2] ya', attachments: [image('/d/a.png'), image('/d/b.png')] });

    const result = replaceByPath(draft, { kind: 'image', index: 0 }, at(draft.text, draft.text.length));

    expect(result.draft.text).toBe('mira `/d/a.png` y [Imagen 1] ya');
    expect(result.draft.attachments).toHaveLength(1);
    expect(result.draft.attachments[0]?.sourcePath).toBe('/d/b.png');
    expect(result.state.value).toBe(result.draft.text);
    expect(result.state.selectionStart).toBe('mira `/d/a.png`'.length);
  });

  it('usePath_mencion_quitaTokenYPoneRuta', () => {
    const draft = draftOf({ text: 'lee @src/a.ts por favor', mentions: [mention('src/a.ts'), mention('b.ts')] });

    const result = replaceByPath(draft, { kind: 'mention', mention: mention('src/a.ts') }, at(draft.text, 0));

    expect(result.draft.text).toBe('lee `/work/src/a.ts` por favor');
    expect(result.draft.mentions.map((m) => m.relPath)).toEqual(['b.ts']);
  });

  it('usePath_documento_poneRutaEnElCursor', () => {
    const draft = draftOf({ text: 'resume esto ahora', documents: [documentFile('/d/informe.pdf'), documentFile('/d/otro.pdf')] });

    const result = replaceByPath(draft, { kind: 'document', path: '/d/informe.pdf' }, at(draft.text, 'resume esto'.length));

    expect(result.draft.text).toBe('resume esto `/d/informe.pdf`  ahora');
    expect(result.draft.documents.map((d) => d.name)).toEqual(['otro.pdf']);
    expect(result.state.selectionStart).toBe('resume esto `/d/informe.pdf` '.length);
  });

  it('usePath_documentoSinTextoPrevio_ponePrimeroLaRuta', () => {
    const draft = draftOf({ documents: [documentFile('/d/informe.pdf')] });

    const result = replaceByPath(draft, { kind: 'document', path: '/d/informe.pdf' }, at('', 0));

    expect(result.draft.text).toBe('`/d/informe.pdf` ');
    expect(result.draft.documents).toEqual([]);
  });

  it('usePath_imagenSinToken_renumeraYPoneLaRutaEnElCursor', () => {
    const draft = draftOf({ text: 'solo texto [Imagen 2]', attachments: [image('/d/a.png'), image('/d/b.png')] });

    const result = replaceByPath(draft, { kind: 'image', index: 0 }, at(draft.text, 'solo'.length));

    expect(result.draft.text).toBe('solo `/d/a.png`  texto [Imagen 1]');
    expect(result.draft.attachments).toHaveLength(1);
  });

  it('usePath_imagenConElTokenAlFinal_noDejaEspaciosDeMas', () => {
    const draft = draftOf({ text: 'mira [Imagen 1]', attachments: [image('/d/a.png')] });

    const result = replaceByPath(draft, { kind: 'image', index: 0 }, at(draft.text, draft.text.length));

    expect(result.draft.text).toBe('mira `/d/a.png` ');
  });

  it('usePath_imagenPegadaSinRuta_lanzaConElIndice', () => {
    const draft = draftOf({ text: '[Imagen 1]', attachments: [image(null)] });

    expect(() => replaceByPath(draft, { kind: 'image', index: 0 }, at(draft.text, 0))).toThrow(/0/);
  });

  it('usePath_imagenFueraDeRango_lanza', () => {
    expect(() => replaceByPath(draftOf({}), { kind: 'image', index: 3 }, at('', 0))).toThrow(/3/);
  });

  it('usePath_documentoQueNoEstaEnElBorrador_lanzaConSuRuta', () => {
    expect(() => replaceByPath(draftOf({}), { kind: 'document', path: '/d/falta.pdf' }, at('', 0))).toThrow(/falta\.pdf/);
  });
});

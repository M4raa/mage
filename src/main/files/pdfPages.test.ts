import { describe, expect, it } from 'vitest';
import { countPdfPages } from './pdfPages';

const bytesOf = (text: string): Uint8Array => Buffer.from(text, 'latin1');

describe('countPdfPages', () => {
  it('countPdfPages_threePageObjects_three', () => {
    const pdf = bytesOf('1 0 obj<</Type /Page/Parent 2 0 R>>endobj 3 0 obj<</Type/Page>>endobj 4 0 obj<</Type /Page /Contents 9 0 R>>endobj');

    expect(countPdfPages(pdf)).toBe(3);
  });

  it('countPdfPages_pagesNodeNotCounted_one', () => {
    const pdf = bytesOf('2 0 obj<</Type /Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type /Page/Parent 2 0 R>>endobj');

    expect(countPdfPages(pdf)).toBe(1);
  });

  it('countPdfPages_noPageObjects_null', () => {
    // En un PDF con object streams las páginas van comprimidas: un 0 sería mentira.
    expect(countPdfPages(bytesOf('%PDF-1.5 stream xxxx endstream'))).toBeNull();
  });

  it('countPdfPages_empty_null', () => {
    expect(countPdfPages(new Uint8Array())).toBeNull();
  });

  it('countPdfPages_typeNamesThatStartWithPage_notCounted', () => {
    expect(countPdfPages(bytesOf('<</Type /PageLabels>> <</Type /Page>>'))).toBe(1);
  });
});

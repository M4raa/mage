import { describe, expect, it } from 'vitest';
import { readZipMemberText } from './vsixZip';
import { buildZip } from './zipFixture';

// Valida el parser contra buffers reales (ver `zipFixture.ts`): offsets, firmas y el roundtrip de inflate de zlib.

describe('vsixZip', () => {
  it('readZipMemberText_almacenado_devuelveContenido', () => {
    const zip = buildZip([{ name: 'extension/theme/dracula.json', content: '{"colors":{}}' }]);
    expect(readZipMemberText(zip, 'theme/dracula.json')).toBe('{"colors":{}}');
  });

  it('readZipMemberText_deflate_descomprime', () => {
    const body = '{"colors":{"editor.background":"#282a36"}}';
    const zip = buildZip([{ name: 'extension/theme/dracula.json', content: body, deflate: true }]);
    expect(readZipMemberText(zip, 'theme/dracula.json')).toBe(body);
  });

  it('readZipMemberText_sufijoIgnoraPrefijoExtension_yCase', () => {
    const zip = buildZip([{ name: 'Extension/Theme/Dracula.json', content: 'ok' }]);
    expect(readZipMemberText(zip, './theme/dracula.json')).toBe('ok');
  });

  it('readZipMemberText_variosMiembros_eligeElCorrecto', () => {
    const zip = buildZip([
      { name: 'extension/package.json', content: '{"a":1}' },
      { name: 'extension/theme/light.json', content: 'LIGHT' },
      { name: 'extension/theme/dark.json', content: 'DARK', deflate: true },
    ]);
    expect(readZipMemberText(zip, 'theme/dark.json')).toBe('DARK');
    expect(readZipMemberText(zip, 'theme/light.json')).toBe('LIGHT');
  });

  it('readZipMemberText_miembroInexistente_lanza', () => {
    const zip = buildZip([{ name: 'extension/package.json', content: '{}' }]);
    expect(() => readZipMemberText(zip, 'theme/nope.json')).toThrow(/no contiene/);
  });

  it('readZipMemberText_bufferNoZip_lanza', () => {
    expect(() => readZipMemberText(Buffer.from('no soy un zip'), 'x')).toThrow(/ZIP invalido/);
  });

});

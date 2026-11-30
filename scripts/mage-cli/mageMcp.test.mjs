import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseMcpArgs } from './mageMcp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const IMPORT_PATTERN = /(?:import|export)[^'"]*?from\s*'(\.\/[^']+\.mjs)'/g;

// Recorre por análisis estático los imports locales (`./x.mjs`) que carga un módulo, transitivamente.
function localModulesOf(entryName) {
  const seen = new Set();
  const pending = [entryName];
  while (pending.length > 0) {
    const name = pending.pop();
    if (seen.has(name)) continue;
    seen.add(name);
    const text = fs.readFileSync(path.join(HERE, name), 'utf8');
    for (const match of text.matchAll(IMPORT_PATTERN)) pending.push(path.basename(match[1]));
  }
  seen.delete(entryName);
  return [...seen].sort();
}

describe('parseMcpArgs', () => {
  it('parseMcpArgs_formaDelRegistro_devuelveElPerfil', () => {
    expect(parseMcpArgs(['mcp', '--user-data-dir', '/perfil/mage'])).toEqual({ userDataDir: '/perfil/mage' });
  });

  it('parseMcpArgs_sinPerfil_lanza', () => {
    expect(() => parseMcpArgs(['mcp'])).toThrow(JSON.stringify(['mcp']));
  });

  it('parseMcpArgs_perfilVacio_lanza', () => {
    expect(() => parseMcpArgs(['mcp', '--user-data-dir', ''])).toThrow(JSON.stringify(['mcp', '--user-data-dir', '']));
  });

  it('parseMcpArgs_otroComando_lanza', () => {
    expect(() => parseMcpArgs(['stop', '--user-data-dir', '/p'])).toThrow(JSON.stringify(['stop', '--user-data-dir', '/p']));
  });
});

describe('mageMcp', () => {
  it('mageMcp_cargaSoloLosModulosDelRelay', () => {
    expect(localModulesOf('mageMcp.mjs')).toEqual(['hostLink.mjs', 'hostLinkDeps.mjs', 'hostStarter.mjs', 'mcpRelay.mjs', 'messages.mjs']);
  });
});

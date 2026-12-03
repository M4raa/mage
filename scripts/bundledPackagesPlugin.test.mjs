import { describe, expect, it } from 'vitest';
import { packageOf, packagesOfBundle } from './bundledPackagesPlugin';

describe('packagesOfBundle', () => {
  const FONT = 'C:\\m\\node_modules\\.pnpm\\@fontsource-variable+figtree@5.3.0\\node_modules\\@fontsource-variable\\figtree\\files\\figtree-latin-wght-normal.woff2';

  it('packagesOfBundle_chunkWithRenderedModule_includesPackage', () => {
    const chunk = { type: 'chunk', modules: { '/p/node_modules/zod/index.js': { renderedLength: 10 } } };

    expect([...packagesOfBundle([chunk])]).toEqual(['zod']);
  });

  it('packagesOfBundle_chunkWithShakenModule_skipsPackage', () => {
    const chunk = { type: 'chunk', modules: { '/p/node_modules/zod/index.js': { renderedLength: 0 } } };

    expect(packagesOfBundle([chunk]).size).toBe(0);
  });

  it('packagesOfBundle_assetFromPackageFile_includesPackage', () => {
    const asset = { type: 'asset', originalFileNames: [FONT] };

    expect([...packagesOfBundle([asset])]).toEqual(['@fontsource-variable/figtree']);
  });

  it('packagesOfBundle_assetFromOwnSourceOrWithoutOrigin_isIgnored', () => {
    const own = { type: 'asset', originalFileNames: ['/p/src/renderer/logo.svg'] };
    const unknown = { type: 'asset' };

    expect(packagesOfBundle([own, unknown]).size).toBe(0);
  });
});

describe('packageOf', () => {
  it('packageOf_pnpmNestedScoped_returnsInnermostName', () => {
    expect(packageOf('C:\\m\\node_modules\\.pnpm\\@modelcontextprotocol+sdk@1.31.0\\node_modules\\@modelcontextprotocol\\sdk\\dist\\esm\\client\\index.js')).toBe('@modelcontextprotocol/sdk');
  });

  it('packageOf_plainPackageWithVirtualPrefix_returnsName', () => {
    expect(packageOf('\0/proj/node_modules/zod/lib/index.mjs')).toBe('zod');
  });

  it('packageOf_ownSource_null', () => {
    expect(packageOf('/proj/src/main/index.ts')).toBeNull();
  });
});

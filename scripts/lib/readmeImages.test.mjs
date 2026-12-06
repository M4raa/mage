import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SHOTS_DIR = join('docs', 'readme');
const IMAGE_LINK = /(?:src="|\]\()([^")\s]+\.(?:png|jpe?g|gif|svg|webp))/g;

const readme = readFileSync(join(ROOT, 'README.md'), 'utf-8');
const linkedImages = [...readme.matchAll(IMAGE_LINK)].map((match) => match[1]).filter((target) => !/^https?:/.test(target));

describe('README: capturas', () => {
  it('readme_capturasDeDocsReadme_todasEnlazadas', () => {
    const shots = readdirSync(join(ROOT, SHOTS_DIR)).filter((name) => name.endsWith('.png'));

    const unlinked = shots.filter((name) => !linkedImages.includes(`${SHOTS_DIR.replace('\\', '/')}/${name}`));

    expect(shots.length).toBeGreaterThan(0);
    expect(unlinked).toEqual([]);
  });

  it('readme_imagenesRelativas_existenEnDisco', () => {
    const missing = linkedImages.filter((target) => !existsSync(join(ROOT, target)));

    expect(linkedImages.length).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });
});

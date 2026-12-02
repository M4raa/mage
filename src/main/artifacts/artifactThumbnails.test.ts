import { describe, expect, it, vi } from 'vitest';
import { ArtifactThumbnails, MAX_THUMBNAIL_BYTES, THUMBNAIL_CACHE_LIMIT, THUMBNAIL_MAX_IN_FLIGHT } from './artifactThumbnails';
import type { ThumbnailRef } from './artifactsService';

const ACCOUNT = '/home/u/.claude';
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);

function ref(overrides: Partial<ThumbnailRef> = {}): ThumbnailRef {
  return { url: 'https://a.frame.claudeusercontent.com/_f/1/_thumb.img?__frame_t=L', darkUrl: 'https://a.frame.claudeusercontent.com/_f/1/_thumb_dark.img?__frame_t=D', version: '1', ...overrides };
}

interface Rig {
  readonly thumbnails: ArtifactThumbnails;
  readonly getAsset: ReturnType<typeof vi.fn>;
  readonly thumbnailRef: ReturnType<typeof vi.fn>;
}

function rig(getAsset: (url: string) => Promise<Uint8Array>, thumbnailRef: (accountId: string, id: string) => ThumbnailRef | null = () => ref()): Rig {
  const assetMock = vi.fn(getAsset);
  const refMock = vi.fn(thumbnailRef);
  return { thumbnails: new ArtifactThumbnails({ service: { thumbnailRef: refMock }, client: { getAsset: assetMock } }), getAsset: assetMock, thumbnailRef: refMock };
}

describe('ArtifactThumbnails', () => {
  it('get_noRef_null', async () => {
    // Arrange
    const r = rig(async () => JPEG, () => null);

    // Act
    const result = await r.thumbnails.get(ACCOUNT, 'a', false);

    // Assert
    expect(result).toBeNull();
    expect(r.getAsset).not.toHaveBeenCalled();
  });

  it('get_validImage_returnsDataUrlWithItsMime', async () => {
    // Arrange
    const bytes = [JPEG, PNG, WEBP];
    const r = rig(async () => bytes.shift()!, (_account, id) => ref({ url: `https://a.frame.claudeusercontent.com/_f/1/${id}.img` }));

    // Act
    const jpeg = await r.thumbnails.get(ACCOUNT, 'j', false);
    const png = await r.thumbnails.get(ACCOUNT, 'p', false);
    const webp = await r.thumbnails.get(ACCOUNT, 'w', false);

    // Assert
    expect(jpeg?.dataUrl).toBe(`data:image/jpeg;base64,${Buffer.from(JPEG).toString('base64')}`);
    expect(png?.dataUrl.startsWith('data:image/png;base64,')).toBe(true);
    expect(webp?.dataUrl.startsWith('data:image/webp;base64,')).toBe(true);
  });

  it('get_sameVersionTwice_oneFetch', async () => {
    // Arrange
    const r = rig(async () => JPEG);
    await r.thumbnails.get(ACCOUNT, 'a', false);

    // Act
    await r.thumbnails.get(ACCOUNT, 'a', false);

    // Assert
    expect(r.getAsset).toHaveBeenCalledTimes(1);
  });

  it('get_newVersion_refetches', async () => {
    // Arrange
    let version = '1';
    const r = rig(async () => JPEG, () => ref({ version }));
    await r.thumbnails.get(ACCOUNT, 'a', false);
    version = '2';

    // Act
    await r.thumbnails.get(ACCOUNT, 'a', false);

    // Assert
    expect(r.getAsset).toHaveBeenCalledTimes(2);
  });

  it('get_lightAndDark_fetchEachOnceFromItsUrl', async () => {
    // Arrange
    const r = rig(async () => JPEG);

    // Act
    await r.thumbnails.get(ACCOUNT, 'a', false);
    await r.thumbnails.get(ACCOUNT, 'a', true);
    await r.thumbnails.get(ACCOUNT, 'a', true);

    // Assert
    const urls = r.getAsset.mock.calls.map((call) => String(call[0]));
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain('_thumb.img');
    expect(urls[1]).toContain('_thumb_dark.img');
  });

  it('get_darkMissing_usesLight', async () => {
    // Arrange
    const r = rig(async () => JPEG, () => ref({ darkUrl: null }));

    // Act
    await r.thumbnails.get(ACCOUNT, 'a', true);
    await r.thumbnails.get(ACCOUNT, 'a', false);

    // Assert
    expect(r.getAsset).toHaveBeenCalledTimes(1);
    expect(String(r.getAsset.mock.calls[0]![0])).toContain('_thumb.img');
  });

  it('get_concurrentSameKey_oneFetch', async () => {
    // Arrange
    const r = rig(async () => JPEG);

    // Act
    const [first, second] = await Promise.all([r.thumbnails.get(ACCOUNT, 'a', false), r.thumbnails.get(ACCOUNT, 'a', false)]);

    // Assert
    expect(r.getAsset).toHaveBeenCalledTimes(1);
    expect(first).toEqual(second);
  });

  it('get_moreThanFourPending_maxFourInFlight', async () => {
    // Arrange
    let inFlight = 0;
    let peak = 0;
    const releases: (() => void)[] = [];
    const r = rig(async () => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise<void>((resolve) => releases.push(resolve));
      inFlight -= 1;
      return JPEG;
    });
    let settled = false;
    const all = Promise.all(Array.from({ length: 10 }, (_unused, index) => r.thumbnails.get(ACCOUNT, `id${index}`, false))).then(() => {
      settled = true;
    });

    // Act
    while (!settled) {
      await new Promise((resolve) => setImmediate(resolve));
      releases.splice(0).forEach((release) => release());
    }
    await all;

    // Assert
    expect(peak).toBe(THUMBNAIL_MAX_IN_FLIGHT);
    expect(r.getAsset).toHaveBeenCalledTimes(10);
  });

  it('get_unknownMagic_throwsWithFormat', async () => {
    // Arrange
    const r = rig(async () => new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c]));

    // Act + Assert
    await expect(r.thumbnails.get(ACCOUNT, 'a', false)).rejects.toThrow(/3c68746d/);
  });

  it('get_emptyBody_throwsWithFormat', async () => {
    // Arrange
    const r = rig(async () => new Uint8Array());

    // Act + Assert
    await expect(r.thumbnails.get(ACCOUNT, 'a', false)).rejects.toThrow(/formato/);
  });

  it('get_overCapacity_evictsOldest', async () => {
    // Arrange
    const r = rig(async () => JPEG);
    for (let index = 0; index <= THUMBNAIL_CACHE_LIMIT; index += 1) await r.thumbnails.get(ACCOUNT, `id${index}`, false);
    const fetched = r.getAsset.mock.calls.length;

    // Act
    await r.thumbnails.get(ACCOUNT, 'id1', false);
    await r.thumbnails.get(ACCOUNT, 'id0', false);

    // Assert
    expect(fetched).toBe(THUMBNAIL_CACHE_LIMIT + 1);
    expect(r.getAsset).toHaveBeenCalledTimes(fetched + 1);
  });

  it('get_assetError_propagates', async () => {
    // Arrange
    const r = rig(async () => {
      throw new Error('403 de la miniatura');
    });

    // Act + Assert
    await expect(r.thumbnails.get(ACCOUNT, 'a', false)).rejects.toThrow('403 de la miniatura');
  });

  it('get_afterAnError_triesAgain', async () => {
    // Arrange
    const outcomes: (Uint8Array | Error)[] = [new Error('caducado'), JPEG];
    const r = rig(async () => {
      const outcome = outcomes.shift()!;
      if (outcome instanceof Error) throw outcome;
      return outcome;
    });
    await expect(r.thumbnails.get(ACCOUNT, 'a', false)).rejects.toThrow('caducado');

    // Act
    const retry = await r.thumbnails.get(ACCOUNT, 'a', false);

    // Assert
    expect(retry).not.toBeNull();
  });

  it('get_usesTheThumbnailSizeCapAndAnErrorLabelWithoutToken', async () => {
    // Arrange
    const r = rig(async () => JPEG);

    // Act
    await r.thumbnails.get(ACCOUNT, 'a', false);

    // Assert
    const [url, maxBytes, label] = r.getAsset.mock.calls[0]!;
    expect(String(url)).toContain('__frame_t=');
    expect(maxBytes).toBe(MAX_THUMBNAIL_BYTES);
    expect(String(label)).not.toContain('__frame_t');
  });
});

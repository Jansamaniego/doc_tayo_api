import { createHash } from 'node:crypto';
import { DomainError } from '../../../common/errors/domain-error.js';
import { createSampleSignaturePng } from '../../../dev/sample-signature-png.js';
import { decodeSignatureImage, toImageDataUrl } from './signature-image.js';

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A PNG header with the given size and an IHDR chunk; enough for the checks. */
function pngHeader({
  widthPx,
  heightPx,
  firstChunkType = 'IHDR',
  totalBytes = 33,
}: {
  widthPx: number;
  heightPx: number;
  firstChunkType?: string;
  totalBytes?: number;
}): Buffer {
  const bytes = Buffer.alloc(totalBytes);
  Buffer.from(PNG_MAGIC).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write(firstChunkType, 12, 'ascii');
  bytes.writeUInt32BE(widthPx, 16);
  bytes.writeUInt32BE(heightPx, 20);
  return bytes;
}

const fieldCodeOf = (imageBase64: string) => {
  try {
    decodeSignatureImage(imageBase64);
  } catch (error) {
    expect(error).toBeInstanceOf(DomainError);
    const domainError = error as DomainError;
    expect(domainError.code).toBe('VALIDATION_FAILED');
    expect(domainError.options.details).toHaveLength(1);
    expect(domainError.options.details![0]!.field).toBe('imageBase64');
    return domainError.options.details![0]!.code;
  }
  return 'ACCEPTED';
};

describe('decodeSignatureImage (plans/04-prescriptions §7.1, P2)', () => {
  it('accepts a PNG and reads its size from the header', () => {
    const png = createSampleSignaturePng({ widthPx: 400, heightPx: 120 });
    expect(decodeSignatureImage(png.toString('base64'))).toEqual({
      bytes: png,
      contentType: 'image/png',
      byteSize: png.length,
      widthPx: 400,
      heightPx: 120,
      sha256: createHash('sha256').update(png).digest('hex'),
    });
  });

  it('accepts the data URL a canvas produces', () => {
    const png = createSampleSignaturePng({ widthPx: 300, heightPx: 100 });
    expect(
      decodeSignatureImage(`data:image/png;base64,${png.toString('base64')}`)
        .bytes,
    ).toEqual(png);
  });

  it.each([
    ['the smallest size', 100, 30],
    ['the largest size', 2_000, 1_000],
  ])('accepts %s', (_, widthPx, heightPx) => {
    expect(
      fieldCodeOf(pngHeader({ widthPx, heightPx }).toString('base64')),
    ).toBe('ACCEPTED');
  });

  it.each([
    ['too narrow', 99, 120],
    ['too wide', 2_001, 120],
    ['too short', 400, 29],
    ['too tall', 400, 1_001],
  ])('refuses an image %s', (_, widthPx, heightPx) => {
    expect(
      fieldCodeOf(pngHeader({ widthPx, heightPx }).toString('base64')),
    ).toBe('OUT_OF_RANGE');
  });

  it('refuses more than 200 KB', () => {
    expect(
      fieldCodeOf(
        pngHeader({
          widthPx: 400,
          heightPx: 120,
          totalBytes: 204_801,
        }).toString('base64'),
      ),
    ).toBe('TOO_LONG');
    expect(
      fieldCodeOf(
        pngHeader({
          widthPx: 400,
          heightPx: 120,
          totalBytes: 204_800,
        }).toString('base64'),
      ),
    ).toBe('ACCEPTED');
  });

  it.each([
    ['empty text', ''],
    ['text that is not base64', 'not base64!'],
    ['base64 with a bad length', 'iVBORw0KGgo'],
    [
      'a JPEG',
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Array(40).fill(0)]).toString(
        'base64',
      ),
    ],
    ['a GIF', Buffer.from(`GIF89a${'x'.repeat(40)}`).toString('base64')],
    [
      'an SVG',
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>',
      ).toString('base64'),
    ],
    ['the PNG signature alone', Buffer.from(PNG_MAGIC).toString('base64')],
    [
      'a PNG whose first chunk is not IHDR',
      pngHeader({
        widthPx: 400,
        heightPx: 120,
        firstChunkType: 'tEXt',
      }).toString('base64'),
    ],
    [
      'a PNG named as a JPEG data URL',
      `data:image/jpeg;base64,${pngHeader({ widthPx: 400, heightPx: 120 }).toString('base64')}`,
    ],
  ])('refuses %s', (_, imageBase64) => {
    expect(fieldCodeOf(imageBase64)).toBe('INVALID_FORMAT');
  });
});

describe('toImageDataUrl', () => {
  it('makes the data URL an <img> can show without a request', () => {
    expect(toImageDataUrl(Buffer.from('abc'), 'image/png')).toBe(
      'data:image/png;base64,YWJj',
    );
  });
});

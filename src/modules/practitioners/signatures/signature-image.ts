import { createHash } from 'node:crypto';
import { rejectField } from '../../../common/errors/domain-error.js';

/** The same limits are check constraints in the migration `practitioner_signatures`. */
export const MAX_SIGNATURE_BYTES = 204_800;
const MIN_WIDTH_PX = 100;
const MAX_WIDTH_PX = 2_000;
const MIN_HEIGHT_PX = 30;
const MAX_HEIGHT_PX = 1_000;

const PNG_CONTENT_TYPE = 'image/png';
const PNG_MAGIC_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
/** The signature, then the first chunk: length (13), type `IHDR`, width, height. */
const IHDR_LENGTH_OFFSET = 8;
const IHDR_TYPE_OFFSET = 12;
const IHDR_WIDTH_OFFSET = 16;
const IHDR_HEIGHT_OFFSET = 20;
const IHDR_DATA_LENGTH = 13;
const SMALLEST_PNG_HEADER_BYTES = 33;
/** What `canvas.toDataURL('image/png')` puts in front of the base64. */
const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';
const STRICT_BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const IMAGE_FIELD = 'imageBase64';

export interface SignatureImage {
  bytes: Buffer;
  contentType: typeof PNG_CONTENT_TYPE;
  byteSize: number;
  widthPx: number;
  heightPx: number;
  sha256: string;
}

/**
 * Checks an uploaded signature (plans/04-prescriptions §7.1, P2): base64 (or a
 * PNG data URL) of a PNG, recognised by its magic bytes whatever it claims to
 * be, at most 200 KB, its size read from the IHDR chunk and within limits.
 * No image library: nothing past the header is parsed, and the bytes are
 * stored as sent. Any failure is `400 VALIDATION_FAILED` on `imageBase64`.
 */
export function decodeSignatureImage(imageBase64: string): SignatureImage {
  const base64Text = imageBase64.startsWith(PNG_DATA_URL_PREFIX)
    ? imageBase64.slice(PNG_DATA_URL_PREFIX.length)
    : imageBase64;
  if (!STRICT_BASE64.test(base64Text) || base64Text.length % 4 !== 0) {
    rejectField(IMAGE_FIELD, 'INVALID_FORMAT');
  }
  const bytes = Buffer.from(base64Text, 'base64');
  if (bytes.length > MAX_SIGNATURE_BYTES) rejectField(IMAGE_FIELD, 'TOO_LONG');
  const isPngWithHeader =
    bytes.length >= SMALLEST_PNG_HEADER_BYTES &&
    bytes.subarray(0, PNG_MAGIC_BYTES.length).equals(PNG_MAGIC_BYTES) &&
    bytes.readUInt32BE(IHDR_LENGTH_OFFSET) === IHDR_DATA_LENGTH &&
    bytes.toString('ascii', IHDR_TYPE_OFFSET, IHDR_TYPE_OFFSET + 4) === 'IHDR';
  if (!isPngWithHeader) rejectField(IMAGE_FIELD, 'INVALID_FORMAT');
  const widthPx = bytes.readUInt32BE(IHDR_WIDTH_OFFSET);
  const heightPx = bytes.readUInt32BE(IHDR_HEIGHT_OFFSET);
  const isSizeAllowed =
    widthPx >= MIN_WIDTH_PX &&
    widthPx <= MAX_WIDTH_PX &&
    heightPx >= MIN_HEIGHT_PX &&
    heightPx <= MAX_HEIGHT_PX;
  if (!isSizeAllowed) rejectField(IMAGE_FIELD, 'OUT_OF_RANGE');
  return {
    bytes,
    contentType: PNG_CONTENT_TYPE,
    byteSize: bytes.length,
    widthPx,
    heightPx,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

/** The image inline, so an `<img>` shows it without an authenticated request. */
export function toImageDataUrl(bytes: Uint8Array, contentType: string): string {
  return `data:${contentType};base64,${Buffer.from(bytes).toString('base64')}`;
}

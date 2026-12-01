import { crc32, deflateSync } from 'node:zlib';

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const BYTES_PER_PIXEL = 4;
const INK_RGBA = [0x1a, 0x23, 0x7e, 0xff] as const;

function pngChunk(chunkType: string, chunkData: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(chunkData.length);
  const typeAndData = Buffer.concat([
    Buffer.from(chunkType, 'ascii'),
    chunkData,
  ]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(typeAndData));
  return Buffer.concat([length, typeAndData, checksum]);
}

/**
 * A transparent PNG with a blue wavy stroke, like a scribbled signature. For
 * the development seed and the tests only: it is plainly not anyone's
 * signature. Uses no image library (8-bit RGBA, no interlace).
 */
export function createSampleSignaturePng({
  widthPx,
  heightPx,
}: {
  widthPx: number;
  heightPx: number;
}): Buffer {
  const rowLength = 1 + widthPx * BYTES_PER_PIXEL;
  const pixelRows = Buffer.alloc(rowLength * heightPx);
  const strokeHalfWidth = Math.max(1, Math.round(heightPx / 40));
  for (let x = 0; x < widthPx; x++) {
    const strokeY = Math.round(
      heightPx / 2 + (heightPx / 4) * Math.sin((x / widthPx) * Math.PI * 4),
    );
    for (
      let y = Math.max(0, strokeY - strokeHalfWidth);
      y <= Math.min(heightPx - 1, strokeY + strokeHalfWidth);
      y++
    ) {
      // Each row starts with its filter byte (0, none) before the pixels.
      const pixelOffset = y * rowLength + 1 + x * BYTES_PER_PIXEL;
      INK_RGBA.forEach((channel, index) => {
        pixelRows[pixelOffset + index] = channel;
      });
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(widthPx, 0);
  header.writeUInt32BE(heightPx, 4);
  header.writeUInt8(8, 8); // bit depth
  header.writeUInt8(6, 9); // colour type: truecolour with alpha
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(pixelRows)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

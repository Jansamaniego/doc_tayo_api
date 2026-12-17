import { createHmac, timingSafeEqual } from 'node:crypto';

/** 16 bytes of link id and 16 bytes of MAC, base64url without padding. */
const LINK_ID_BYTES = 16;
const MAC_BYTES = 16;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const MAC_CONTEXT = 'doctayo:prescription-share-link:v1:';

function toLinkIdBytes(linkId: string): Buffer {
  return Buffer.from(linkId.replace(/-/g, ''), 'hex');
}

function toLinkId(linkIdBytes: Buffer): string {
  const hex = linkIdBytes.toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}

function computeMac({
  linkIdBytes,
  secret,
}: {
  linkIdBytes: Buffer;
  secret: string;
}): Buffer {
  return createHmac('sha256', secret)
    .update(MAC_CONTEXT)
    .update(linkIdBytes)
    .digest()
    .subarray(0, MAC_BYTES);
}

/**
 * The URL token of a share link (plans/04-prescription-sharing S8): the link id
 * and a 128-bit MAC of it with the server secret. The same link always gives
 * the same token, so the QR can be drawn again; without the secret, the
 * stored id is not enough to build a URL that opens.
 */
export function createShareLinkToken({
  linkId,
  secret,
}: {
  linkId: string;
  secret: string;
}): string {
  const linkIdBytes = toLinkIdBytes(linkId);
  return Buffer.concat([
    linkIdBytes,
    computeMac({ linkIdBytes, secret }),
  ]).toString('base64url');
}

/** The link id a token carries, or `null` when it is malformed or its MAC is wrong. */
export function readShareLinkToken({
  token,
  secret,
}: {
  token: string;
  secret: string;
}): string | null {
  if (!TOKEN_PATTERN.test(token)) return null;
  const tokenBytes = Buffer.from(token, 'base64url');
  if (tokenBytes.length !== LINK_ID_BYTES + MAC_BYTES) return null;
  // Only the canonical spelling: other base64 strings can decode to the same bytes.
  if (tokenBytes.toString('base64url') !== token) return null;
  const linkIdBytes = tokenBytes.subarray(0, LINK_ID_BYTES);
  const givenMac = tokenBytes.subarray(LINK_ID_BYTES);
  const expectedMac = computeMac({ linkIdBytes, secret });
  return timingSafeEqual(givenMac, expectedMac) ? toLinkId(linkIdBytes) : null;
}

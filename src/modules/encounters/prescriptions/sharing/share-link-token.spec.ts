import {
  createShareLinkToken,
  readShareLinkToken,
} from './share-link-token.js';

const SECRET = 'a-share-link-secret-of-at-least-32-bytes';
const OTHER_SECRET = 'another-share-link-secret-of-32-bytes!!';
const LINK_ID = '019b2c3d-4e5f-7a8b-9c0d-1e2f3a4b5c6d';
const OTHER_LINK_ID = '019b2c3d-4e5f-7a8b-9c0d-1e2f3a4b5c6e';

describe('share link tokens', () => {
  const token = createShareLinkToken({ linkId: LINK_ID, secret: SECRET });

  it('is 43 URL-safe characters (the link id and a 128-bit MAC)', () => {
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('is the same for the same link and secret, so the QR can be drawn again', () => {
    expect(createShareLinkToken({ linkId: LINK_ID, secret: SECRET })).toBe(
      token,
    );
    expect(
      createShareLinkToken({ linkId: OTHER_LINK_ID, secret: SECRET }),
    ).not.toBe(token);
    expect(
      createShareLinkToken({ linkId: LINK_ID, secret: OTHER_SECRET }),
    ).not.toBe(token);
  });

  it('reads back the link id', () => {
    expect(readShareLinkToken({ token, secret: SECRET })).toBe(LINK_ID);
  });

  it('refuses another secret, a changed MAC, another link id, a truncated or a malformed token', () => {
    const lastCharacter = token.at(-1) === 'A' ? 'B' : 'A';
    const otherLinkToken = createShareLinkToken({
      linkId: OTHER_LINK_ID,
      secret: SECRET,
    });
    // The other link's id with this link's MAC.
    const swappedToken = otherLinkToken.slice(0, 22) + token.slice(22);
    for (const badToken of [
      token.slice(0, -1) + lastCharacter,
      swappedToken,
      token.slice(0, 42),
      `${token}A`,
      '',
      'not a token at all',
      `${token.slice(0, 42)}=`,
      token.replace(/./, '+'),
    ]) {
      expect(
        readShareLinkToken({ token: badToken, secret: SECRET }),
      ).toBeNull();
    }
    expect(readShareLinkToken({ token, secret: OTHER_SECRET })).toBeNull();
  });

  it('refuses a token longer than any real one without decoding it', () => {
    expect(
      readShareLinkToken({ token: 'A'.repeat(10_000), secret: SECRET }),
    ).toBeNull();
  });
});

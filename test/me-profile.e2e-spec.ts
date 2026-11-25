import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { vi } from 'vitest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { captureOutput } from './setup/capture-output.js';
import { createTestApp } from './setup/create-test-app.js';
import { createActiveUser, type TestUser } from './support/auth.js';
import { createOwnerClient, resetTenancyData } from './support/db.js';
import { deliverMail, mailbox, tokenFromLink } from './support/mail.js';
import { ResettableThrottlerStorage } from './support/resettable-throttler-storage.js';
import { MINUTE, TestClock } from './support/test-clock.js';

const API = '/api/v1';

/** PATCH /me, POST /me/email, POST /auth/email/verify (plans/03 §6.4, §11.5). */
describe('profile and email change (real PostgreSQL)', () => {
  let app: NestExpressApplication;
  let owner: PrismaClient;
  let clock: TestClock;
  let throttle: ResettableThrottlerStorage;
  let user: TestUser;

  beforeAll(async () => {
    owner = createOwnerClient();
    clock = new TestClock();
    app = await createTestApp({ productionAuthenticator: true, clock });
    throttle = app.get(ThrottlerStorage) as ResettableThrottlerStorage;
  });
  afterAll(async () => {
    await app.close();
    await owner.$disconnect();
  });
  beforeEach(async () => {
    throttle.reset();
    await resetTenancyData(owner);
    mailbox(app).clear();
    user = await createActiveUser(owner, 'doc@example.com', {
      fullName: 'Dr. Old Name',
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const http = () => request(app.getHttpServer());
  const login = (email: string, password = user.password) =>
    http().post(`${API}/auth/login`).send({ email, password });
  const signIn = async () =>
    (await login(user.email).expect(200)).body.data.accessToken as string;
  const patchMe = (token: string, body: object) =>
    http()
      .patch(`${API}/me`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  const changeEmail = (token: string, body: object) =>
    http()
      .post(`${API}/me/email`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  const verify = (token: string) =>
    http().post(`${API}/auth/email/verify`).send({ token });
  const emailedToken = async () => {
    await deliverMail(app);
    return tokenFromLink(mailbox(app).mails.at(-1)!, '/verify-email');
  };

  describe('PATCH /me', () => {
    it('updates the name (trimmed) and returns the GET /me shape; audited', async () => {
      const token = await signIn();
      const res = await patchMe(token, { fullName: '  Dr. New Name ' }).expect(
        200,
      );
      expect(res.body.data).toMatchObject({
        id: user.id,
        email: user.email,
        fullName: 'Dr. New Name',
        platformRole: 'none',
      });
      expect(
        (
          await http()
            .get(`${API}/me`)
            .set('Authorization', `Bearer ${token}`)
            .expect(200)
        ).body.data.fullName,
      ).toBe('Dr. New Name');
      expect(
        await owner.auditLog.count({
          where: { action: 'user.profile_updated', entityId: user.id },
        }),
      ).toBe(1);
    });

    it('rejects a blank or over-long name and unknown fields (email, phone, status)', async () => {
      const token = await signIn();
      await patchMe(token, { fullName: '   ' }).expect(400);
      await patchMe(token, { fullName: 'x'.repeat(201) }).expect(400);
      await patchMe(token, { email: 'x@example.com' }).expect(400);
      await patchMe(token, { phone: '+639171234567' }).expect(400);
      await patchMe(token, { status: 'deactivated' }).expect(400);
      expect(
        (await owner.user.findUniqueOrThrow({ where: { id: user.id } }))
          .fullName,
      ).toBe('Dr. Old Name');
    });

    it('needs authentication', async () => {
      await http().patch(`${API}/me`).send({ fullName: 'X' }).expect(401);
    });
  });

  describe('POST /me/email', () => {
    it('wrong current password: 400 PASSWORD_INCORRECT, nothing sent', async () => {
      const res = await changeEmail(await signIn(), {
        newEmail: 'new@example.com',
        currentPassword: 'not my password 123',
      }).expect(400);
      expect(res.body.error.details[0]).toMatchObject({
        field: 'currentPassword',
        code: 'PASSWORD_INCORRECT',
      });
      await deliverMail(app);
      expect(mailbox(app).mails).toHaveLength(0);
    });

    it('a free address: 202 and one email to the NEW address with a link; the email is unchanged until verified', async () => {
      const res = await changeEmail(await signIn(), {
        newEmail: ' New@Example.com ',
        currentPassword: user.password,
      }).expect(202);
      expect(res.body).toEqual({ data: { accepted: true } });
      await deliverMail(app);
      expect(mailbox(app).mails).toHaveLength(1);
      expect(mailbox(app).mails[0]!.to[0]!.address).toBe('new@example.com');
      expect(
        (await owner.user.findUniqueOrThrow({ where: { id: user.id } })).email,
      ).toBe('doc@example.com');
      expect(
        await owner.auditLog.count({
          where: { action: 'user.email_change_requested' },
        }),
      ).toBe(1);
    });

    it('a taken address: the same 202 and no email (no enumeration)', async () => {
      await createActiveUser(owner, 'taken@example.com');
      const res = await changeEmail(await signIn(), {
        newEmail: 'taken@example.com',
        currentPassword: user.password,
      }).expect(202);
      expect(res.body).toEqual({ data: { accepted: true } });
      await deliverMail(app);
      expect(mailbox(app).mails).toHaveLength(0);
    });

    it('rejects an invalid address', async () => {
      await changeEmail(await signIn(), {
        newEmail: 'not-an-email',
        currentPassword: user.password,
      }).expect(400);
    });

    it('is throttled per user', async () => {
      const token = await signIn();
      for (let i = 0; i < 5; i++) {
        await changeEmail(token, {
          newEmail: `n${i}@example.com`,
          currentPassword: user.password,
        }).expect(202);
      }
      const res = await changeEmail(token, {
        newEmail: 'n9@example.com',
        currentPassword: user.password,
      }).expect(429);
      expect(res.body.error.code).toBe('RATE_LIMITED');
    });
  });

  describe('POST /auth/email/verify', () => {
    it('changes the email, marks it verified, ends every session, notifies the old address; login works with the new email only', async () => {
      const first = await signIn();
      const second = await signIn();
      await changeEmail(first, {
        newEmail: 'new@example.com',
        currentPassword: user.password,
      }).expect(202);
      const token = await emailedToken();
      mailbox(app).clear();
      clock.advance(MINUTE);

      await verify(token).expect(204);
      const row = await owner.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      expect(row.email).toBe('new@example.com');
      expect(row.emailVerifiedAt!.getTime()).toBe(clock.now().getTime());
      for (const t of [first, second]) {
        await http()
          .get(`${API}/me`)
          .set('Authorization', `Bearer ${t}`)
          .expect(401);
      }
      await deliverMail(app);
      expect(mailbox(app).mails).toHaveLength(1);
      expect(mailbox(app).mails[0]!.to[0]!.address).toBe('doc@example.com');
      expect(mailbox(app).mails[0]!.subject).toMatch(/email.*changed/i);

      await login('doc@example.com').expect(401);
      await login('new@example.com').expect(200);
      expect(
        await owner.auditLog.count({
          where: { action: 'user.email_changed', entityId: user.id },
        }),
      ).toBe(1);
    });

    it('a used, expired, unknown or other-type token is TOKEN_INVALID', async () => {
      const token = await signIn();
      await changeEmail(token, {
        newEmail: 'new@example.com',
        currentPassword: user.password,
      }).expect(202);
      const emailed = await emailedToken();
      await verify(emailed).expect(204);
      expect((await verify(emailed).expect(400)).body.error.code).toBe(
        'TOKEN_INVALID',
      );

      const again = await signIn2('new@example.com');
      await changeEmail(again, {
        newEmail: 'third@example.com',
        currentPassword: user.password,
      }).expect(202);
      const expiring = await emailedToken();
      clock.advance(31 * MINUTE);
      expect((await verify(expiring).expect(400)).body.error.code).toBe(
        'TOKEN_INVALID',
      );

      await verify('A'.repeat(43)).expect(400);
      await http()
        .post(`${API}/auth/password/forgot`)
        .send({ email: 'new@example.com' })
        .expect(202);
      await deliverMail(app);
      const resetToken = tokenFromLink(
        mailbox(app).mails.at(-1)!,
        '/reset-password',
      );
      expect((await verify(resetToken).expect(400)).body.error.code).toBe(
        'TOKEN_INVALID',
      );
    });

    it('only the newest link works', async () => {
      const token = await signIn();
      await changeEmail(token, {
        newEmail: 'one@example.com',
        currentPassword: user.password,
      }).expect(202);
      const older = await emailedToken();
      await changeEmail(token, {
        newEmail: 'two@example.com',
        currentPassword: user.password,
      }).expect(202);
      const newer = await emailedToken();
      await verify(older).expect(400);
      await verify(newer).expect(204);
      expect(
        (await owner.user.findUniqueOrThrow({ where: { id: user.id } })).email,
      ).toBe('two@example.com');
    });

    it('the address was taken in the meantime: 409 and nothing changes', async () => {
      await changeEmail(await signIn(), {
        newEmail: 'race@example.com',
        currentPassword: user.password,
      }).expect(202);
      const token = await emailedToken();
      await createActiveUser(owner, 'race@example.com');
      expect((await verify(token).expect(409)).body.error.code).toBe(
        'CONFLICT_UNIQUE',
      );
      expect(
        (await owner.user.findUniqueOrThrow({ where: { id: user.id } })).email,
      ).toBe('doc@example.com');
    });

    it('a deactivated account cannot complete it', async () => {
      await changeEmail(await signIn(), {
        newEmail: 'new@example.com',
        currentPassword: user.password,
      }).expect(202);
      const token = await emailedToken();
      await owner.user.update({
        where: { id: user.id },
        data: { status: 'deactivated' },
      });
      await verify(token).expect(400);
    });

    it('rejects a malformed body', async () => {
      await http().post(`${API}/auth/email/verify`).send({}).expect(400);
      await http()
        .post(`${API}/auth/email/verify`)
        .send({ token: 'x'.repeat(600) })
        .expect(400);
    });

    it('never logs the addresses or the token', async () => {
      const capture = captureOutput();
      let token = '';
      try {
        await changeEmail(await signIn(), {
          newEmail: 'secret.new@example.com',
          currentPassword: user.password,
        }).expect(202);
        token = await emailedToken();
        await verify(token).expect(204);
      } finally {
        capture.restore();
      }
      expect(capture.text()).not.toContain('secret.new@example.com');
      expect(capture.text()).not.toContain(token);
    });
  });

  async function signIn2(email: string) {
    return (await login(email).expect(200)).body.data.accessToken as string;
  }
});

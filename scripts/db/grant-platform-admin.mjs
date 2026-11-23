// Gives an existing account the platform-admin role (plans/03 D7: never over HTTP).
//
//   npm run admin:grant -- someone@example.com     (builds first, reads .env)
//
// Uses the app's runtime role (DATABASE_URL). Audited; running it twice is harmless.
import { NestFactory } from '@nestjs/core';

const email = process.argv[2];
if (!email) {
  process.stderr.write('Usage: npm run admin:grant -- <email>\n');
  process.exit(2);
}

const { AppModule } = await import('../../dist/app.module.js');
const { grantPlatformAdmin } = await import(
  '../../dist/modules/admin/grant-platform-admin.js'
);

const app = await NestFactory.createApplicationContext(AppModule, {
  logger: ['error', 'warn'],
});
try {
  const { granted } = await grantPlatformAdmin(app, email);
  process.stdout.write(
    granted
      ? `${email} is now a platform admin.\n`
      : `${email} was already a platform admin.\n`,
  );
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
  process.exitCode = 1;
} finally {
  await app.close();
}

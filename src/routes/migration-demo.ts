import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { AuthEnv } from '../auth/middleware.ts';
import { authNoStore, extractBearerToken } from '../auth/middleware.ts';
import { isCloudError, CloudError } from '../contracts/errors.ts';
import type { AppConfig } from '../infra/config.ts';
import {
  MIGRATION_DEMO_MAX_BYTES, MigrationDemoService, migrationBegin, migrationJobId,
  migrationProjectId, migrationVerifier,
} from '../services/migration-demo-service.ts';

export function migrationDemoEnabled(config: AppConfig, env = process.env) {
  const local = (url: string | undefined) => {
    if (!url) return false;
    try { return ['127.0.0.1', 'localhost'].includes(new URL(url).hostname); } catch { return false; }
  };
  return local(config.DATABASE_URL) && local(config.REDIS_URL) && local(config.S3_ENDPOINT) &&
    (!config.S3_PUBLIC_ENDPOINT || local(config.S3_PUBLIC_ENDPOINT)) && config.S3_BUCKET === 'migration-demo' && config.PG_POOL_MAX >= 4 &&
    env.MOTION_MIGRATION_DEMO === '1' && config.NODE_ENV !== 'production' &&
    config.AUTH_MODE === 'dev' && config.MODEL_GATEWAY_MODE === 'mock' &&
    config.BIND_HOST === '127.0.0.1' && config.APP_PUBLIC_ORIGIN === 'http://127.0.0.1:4173' && config.PORT === 4173;
}

export function createMigrationDemoRouter(service: MigrationDemoService, authenticate: MiddlewareHandler<AuthEnv>) {
  const app = new Hono<AuthEnv>();
  const base = '/motion-api/migration-demo';
  app.use(base + '/*', authNoStore, async (c, next) => {
    if (c.req.header('x-openmotion-workspace-id') || c.req.header('host') !== '127.0.0.1:4173' ||
        (c.req.header('origin') && c.req.header('origin') !== 'http://127.0.0.1:4173')) {
      return c.json({ error: 'Local demo origin required.' }, 403);
    }
    await next();
  });
  app.onError((err, c) => {
    if (isCloudError(err)) return c.json(err.toJSON(), err.status as 400);
    if (err instanceof HTTPException && err.status === 413) return c.json({ error: 'Demo payload exceeds the size limit.' }, 413);
    if (err instanceof z.ZodError || err instanceof SyntaxError) return c.json({ error: 'Invalid demo request.' }, 400);
    // Do not expose request or database internals, including credential hashes.
    return c.json({ error: 'Demo request failed.' }, 500);
  });
  const smallBody = bodyLimit({ maxSize: 64 * 1024 });
  const proof = z.object({ verifier: migrationVerifier }).strict();
  const sessionOnly: MiddlewareHandler<AuthEnv> = async (c, next) => {
    const auth = c.get('auth');
    if (auth.authMethod !== 'session_cookie' || !auth.sessionId) {
      throw new CloudError('FORBIDDEN', 'Next browser session required.', { status: 403, applied: false });
    }
    await next();
  };
  app.post(base + '/begin', smallBody, async c => c.json(await service.begin(migrationBegin.parse(await c.req.json()))));
  app.post(base + '/:jobId/confirm', authenticate, sessionOnly, async c =>
    c.json(await service.confirm(migrationJobId.parse(c.req.param('jobId')), c.get('auth'))));
  app.get(base + '/:jobId/result', authenticate, sessionOnly, async c =>
    c.json(await service.result(migrationJobId.parse(c.req.param('jobId')), c.get('auth'))));
  for (const action of ['status', 'finalize', 'cancel'] as const) {
    app.post(base + '/:jobId/' + action, smallBody, async c => {
      const { verifier } = proof.parse(await c.req.json());
      return c.json(await service[action](migrationJobId.parse(c.req.param('jobId')), verifier));
    });
  }
  app.post(base + '/:jobId/ticket', smallBody, async c => {
    const { verifier, sourceProjectId } = proof.extend({ sourceProjectId: migrationProjectId }).parse(await c.req.json());
    return c.json(await service.ticket(migrationJobId.parse(c.req.param('jobId')), verifier, sourceProjectId));
  });
  app.put(base + '/:jobId/upload/:sourceProjectId', bodyLimit({ maxSize: MIGRATION_DEMO_MAX_BYTES }), async c => {
    const ticket = migrationVerifier.parse(extractBearerToken(c.req.raw));
    return c.json(await service.upload(migrationJobId.parse(c.req.param('jobId')),
      migrationProjectId.parse(c.req.param('sourceProjectId')), ticket, Buffer.from(await c.req.arrayBuffer())));
  });
  app.post(base + '/:jobId/revoke', authenticate, sessionOnly, async c =>
    c.json(await service.revoke(migrationJobId.parse(c.req.param('jobId')), c.get('auth'))));
  return app;
}

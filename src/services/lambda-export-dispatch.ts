import { and, eq, inArray, like, lt, sql } from 'drizzle-orm';
import type { Queue } from 'bullmq';
import { exportRenderPayloadSchema } from '../contracts/jobs.ts';
import type { Database } from '../db/client.ts';
import { jobs } from '../db/schema/jobs.ts';
import { jobChannel, type RedisEventBus } from '../infra/redis.ts';

const lambdaExecutionGraceMs = 16 * 60_000;
type ProgressBus = Pick<RedisEventBus, 'publish'>;

async function publishTerminal(events: ProgressBus, row: typeof jobs.$inferSelect) {
  await events.publish(jobChannel(row.id), {
    jobId: row.id, workspaceId: row.workspaceId, projectId: row.projectId, kind: row.kind,
    state: row.state, stage: row.stage, progress: row.progress, errorCode: row.errorCode, ts: Date.now(),
  });
}

/** The jobs row is also the transactional outbox until BullMQ has accepted its UUID. */
export async function reconcileLambdaExports(db: Database, queue: Queue, events: ProgressBus) {
  // A hard timeout cannot run the renderer's finally block. No invocation lives beyond 15 minutes.
  const terminalState = sql`case when ${jobs.state} = 'cancelling' then 'cancelled' else 'failed' end`;
  const abandoned = await db.update(jobs).set({
    state: terminalState, stage: terminalState,
    errorCode: sql`case when ${jobs.state} = 'running' then 'EXPORT_WORKER_LOST' end`,
    terminalAt: new Date(), updatedAt: new Date(),
  }).where(and(
    eq(jobs.kind, 'export_render'), like(jobs.workerId, 'lambda-%'),
    inArray(jobs.state, ['running', 'cancelling']), lt(jobs.startedAt, new Date(Date.now() - lambdaExecutionGraceMs)),
  )).returning();
  for (const row of abandoned) await publishTerminal(events, row);

  const pending = await db.select().from(jobs).where(and(
    eq(jobs.kind, 'export_render'), eq(jobs.state, 'queued'),
    sql`${jobs.inputPayload}->>'lambdaDispatchPending' = 'true'`,
  )).orderBy(jobs.createdAt, jobs.id).limit(100);
  for (const row of pending) {
    const payload = exportRenderPayloadSchema.safeParse({
      ...row.inputPayload, jobId: row.id, workspaceId: row.workspaceId, projectId: row.projectId,
      versionId: row.versionId, revision: row.revision, workId: row.workId ?? undefined,
    });
    if (!payload.success) {
      const [failed] = await db.update(jobs).set({
        state: 'failed', stage: 'failed', failureStage: 'enqueue', errorCode: 'QUEUE_ENQUEUE_FAILED',
        errorMessage: 'Invalid stored render payload', terminalAt: new Date(), updatedAt: new Date(),
      }).where(and(eq(jobs.id, row.id), eq(jobs.state, 'queued'))).returning();
      if (failed) await publishTerminal(events, failed);
      continue;
    }
    await queue.add('export_render', payload.data, { jobId: row.id, priority: 1, attempts: 1 });
    await db.update(jobs).set({ inputPayload: sql`${jobs.inputPayload} - 'lambdaDispatchPending'` })
      .where(eq(jobs.id, row.id));
  }
}

import { GetQueueAttributesCommand, SendMessageCommand, SQSClient } from '@aws-sdk/client-sqs';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Logger } from './logger.ts';

export const LAMBDA_RENDER_QUEUE = 'render-export-lambda';
export const RENDER_WAKE_MESSAGE = 'openmotion.render.wake.v1';

export function routesToLambda(targets: ReadonlySet<string>, payload: object): boolean {
  return targets.has('*') || ('projectId' in payload && typeof payload.projectId === 'string' && targets.has(payload.projectId));
}

/** Count immediately runnable jobs, including work abandoned by a terminated invocation. */
export async function availableRenderWakes(queue: Queue, redis: Redis, concurrency: number): Promise<number> {
  if (await queue.isPaused()) return 0;
  const counts = await queue.getJobCounts('waiting', 'prioritized', 'active', 'delayed');
  let waiting = counts.waiting + counts.prioritized;
  if (!waiting && counts.delayed) {
    // BullMQ's delayed set uses epoch milliseconds in the high bits and 12 ordering bits.
    const [, score] = await redis.zrange(queue.toKey('delayed'), 0, 0, 'WITHSCORES');
    if (score && Math.floor(Number(score) / 4096) <= Date.now()) waiting = 1;
  }
  const slots = Math.min(waiting, Math.max(0, concurrency - counts.active));
  if (slots || !counts.active) return slots;
  for (const job of await queue.getActive(0, -1)) {
    if (!await redis.exists(queue.toKey(`${job.id}:lock`))) return 1;
  }
  return 0;
}

/** Redis keeps pending work if the producer crashes between enqueue and SendMessage. */
export function startRenderWakeDispatcher(options: {
  queue: Queue;
  redis: Redis;
  url: string;
  region: string;
  concurrency: number;
  logger: Logger;
  repair: () => Promise<void>;
}) {
  const { queue, redis, url, region, concurrency, logger, repair } = options;
  const sqs = new SQSClient({ region });
  let pending: Promise<void> | undefined;
  let closed = false;
  async function reconcile() {
    // Only one API replica dispatches per interval. A crashed replica releases its lease automatically.
    if (!await redis.set(queue.toKey('wake-dispatch'), '1', 'EX', 5, 'NX')) return;
    await repair();
    const needed = await availableRenderWakes(queue, redis, concurrency);
    if (!needed) return;
    const { Attributes } = await sqs.send(new GetQueueAttributesCommand({
      QueueUrl: url, AttributeNames: ['ApproximateNumberOfMessages'],
    }));
    // In-flight messages may belong to invocations already rendering other jobs.
    const visible = Number(Attributes?.ApproximateNumberOfMessages ?? 0);
    for (let i = visible; i < needed; i++) {
      await sqs.send(new SendMessageCommand({ QueueUrl: url, MessageBody: RENDER_WAKE_MESSAGE }));
    }
  }
  function wake() {
    if (closed || pending) return;
    pending = reconcile().catch(error => {
      logger.warn('Render wake dispatch will retry', { error });
    }).finally(() => { pending = undefined; });
  }
  const timer = setInterval(wake, 5000);
  timer.unref();
  wake();
  return {
    wake,
    async close() {
      closed = true;
      clearInterval(timer);
      await pending;
      sqs.destroy();
    },
  };
}

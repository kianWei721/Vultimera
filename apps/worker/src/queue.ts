import { Queue, Worker, type JobsOptions } from "bullmq"
import IORedis from "ioredis"
import {
  GENERATION_QUEUE_NAME,
  WORKER_RETRY_ATTEMPTS,
  WORKER_RETRY_BACKOFF_MS,
} from "@moto/shared"
import { updateProviderHealthScore } from "@moto/db"
import { processGenerateJob, type GenerateJobDeps } from "./jobs/generate"
import { processWorkflowStepJob, type WorkflowStepJobDeps } from "./jobs/workflow-step"
import {
  loadProviders,
  ProviderRouter,
  type GenerateJobPayload,
  type GenerationQueuePayload,
  type WorkflowStepJobPayload,
} from "./providers"

export const DEFAULT_GENERATION_JOB_OPTIONS: JobsOptions = {
  attempts: WORKER_RETRY_ATTEMPTS,
  backoff: { type: "exponential", delay: WORKER_RETRY_BACKOFF_MS },
  removeOnComplete: 500,
  removeOnFail: 1000,
}

export function createRedisConnection(redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379"): IORedis {
  return new IORedis(redisUrl, { maxRetriesPerRequest: null })
}

export function createGenerationQueue(connection: IORedis): Queue<GenerationQueuePayload> {
  return new Queue<GenerationQueuePayload>(GENERATION_QUEUE_NAME, {
    connection,
    defaultJobOptions: DEFAULT_GENERATION_JOB_OPTIONS,
  })
}

export async function enqueueGenerateJob(
  queue: Queue<GenerationQueuePayload>,
  payload: GenerateJobPayload,
  opts?: JobsOptions,
) {
  return queue.add("generate", payload, {
    ...DEFAULT_GENERATION_JOB_OPTIONS,
    jobId: payload.taskId,
    ...opts,
  })
}

export async function enqueueWorkflowStepJob(
  queue: Queue<GenerationQueuePayload>,
  payload: WorkflowStepJobPayload,
  opts?: JobsOptions,
) {
  return queue.add("workflow-step", payload, {
    ...DEFAULT_GENERATION_JOB_OPTIONS,
    jobId: payload.taskId,
    ...opts,
  })
}

export function createGenerationWorker(
  connection: IORedis,
  deps?: Partial<GenerateJobDeps> & { workflowStore?: WorkflowStepJobDeps["store"] },
) {
  const router =
    deps?.router ??
    new ProviderRouter(loadProviders(), {
      onHealthChange: (providerId, healthy) => {
        void updateProviderHealthScore(providerId, healthy ? 100 : 0)
      },
    })
  const concurrency = Number(process.env.WORKER_CONCURRENCY ?? 2)

  return new Worker<GenerationQueuePayload>(
    GENERATION_QUEUE_NAME,
    async (job) => {
      const attemptCtx = {
        attemptsMade: job.attemptsMade,
        maxAttempts: job.opts.attempts ?? WORKER_RETRY_ATTEMPTS,
      }
      if (job.name === "workflow-step" || job.data.kind === "workflow-step") {
        return processWorkflowStepJob(
          job.data as WorkflowStepJobPayload,
          { router, store: deps?.workflowStore, timeoutMs: deps?.timeoutMs },
          attemptCtx,
        )
      }
      return processGenerateJob(
        job.data as GenerateJobPayload,
        { router, store: deps?.store, timeoutMs: deps?.timeoutMs },
        attemptCtx,
      )
    },
    { connection, concurrency },
  )
}

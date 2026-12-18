/**
 * Web 端 BullMQ 生成任务生产者（T05 / T09）。
 * 挂在 globalThis 避免 next dev 热重载重复创建 Redis 连接。
 */
import { Queue } from "bullmq"
import IORedis from "ioredis"
import {
  GENERATION_QUEUE_NAME,
  WORKER_RETRY_ATTEMPTS,
  WORKER_RETRY_BACKOFF_MS,
  type AspectRatio,
  type ImageSize,
} from "@moto/shared"

export interface EnqueueGeneratePayload {
  kind?: "generate"
  taskId: string
  tenantId: string
  userId: string
  prefer?: string[]
  request: {
    prompt: string
    refImages: string[]
    ratio: AspectRatio
    size: ImageSize
    count: number
    watermark?: boolean
    tenantId: string
    taskId: string
    modelId: string
    routeId: string
  }
}

export interface EnqueueWorkflowStepPayload {
  kind: "workflow-step"
  taskId: string
  tenantId: string
  userId: string
  workflowId: string
  stepId: string
  workflowRunId: string
  userPrompt?: string | null
  userRefUrls: string[]
  aspectRatio?: AspectRatio
  prefer?: string[]
}

type QueuePayload = EnqueueGeneratePayload | EnqueueWorkflowStepPayload

const globalForQueue = globalThis as unknown as {
  __motoGenQueue?: Queue<QueuePayload>
}

function getGenerationQueue(): Queue<QueuePayload> {
  if (!globalForQueue.__motoGenQueue) {
    const connection = new IORedis(process.env.REDIS_URL ?? "redis://localhost:6379", {
      maxRetriesPerRequest: null,
    })
    globalForQueue.__motoGenQueue = new Queue<QueuePayload>(GENERATION_QUEUE_NAME, {
      connection,
      defaultJobOptions: {
        attempts: WORKER_RETRY_ATTEMPTS,
        backoff: { type: "exponential", delay: WORKER_RETRY_BACKOFF_MS },
        removeOnComplete: 500,
        removeOnFail: 1000,
      },
    })
  }
  return globalForQueue.__motoGenQueue
}

export async function enqueueGenerationTask(payload: EnqueueGeneratePayload): Promise<void> {
  const queue = getGenerationQueue()
  await queue.add("generate", payload, { jobId: payload.taskId })
}

export async function enqueueWorkflowStepTask(payload: EnqueueWorkflowStepPayload): Promise<void> {
  const queue = getGenerationQueue()
  await queue.add("workflow-step", payload, { jobId: payload.taskId })
}

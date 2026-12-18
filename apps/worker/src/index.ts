import "./load-env"
import { loadProviders } from "./providers"
import { createGenerationQueue, createGenerationWorker, createRedisConnection } from "./queue"

const loadedProviderIds = Object.keys(loadProviders())
const queueConn = createRedisConnection()
const workerConn = createRedisConnection()

export const generationQueue = createGenerationQueue(queueConn)
export const generationWorker = createGenerationWorker(workerConn)

generationWorker.on("completed", (job) => {
  console.log(`[worker] task=${job.data.taskId} finished`)
})

generationWorker.on("failed", (job, err) => {
  console.error(`[worker] task=${job?.data?.taskId ?? job?.id} failed: ${err.message}`)
})

generationWorker.on("error", (err) => {
  console.error(`[worker] queue error: ${err.message}`)
})

console.log(`[worker] generation queue listening (providers=${loadedProviderIds.join(",") || "none"})`)

async function shutdown(signal: string) {
  console.log(`[worker] received ${signal}, closing...`)
  await generationWorker.close()
  await generationQueue.close()
  await Promise.all([workerConn.quit(), queueConn.quit()])
  process.exit(0)
}

process.on("SIGINT", () => void shutdown("SIGINT"))
process.on("SIGTERM", () => void shutdown("SIGTERM"))

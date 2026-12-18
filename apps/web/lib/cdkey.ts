import { AppError, type CdkeyRecordDTO } from "@moto/shared"
import { parseWorkflowId } from "@moto/domain"
import { z } from "zod"

const redeemSchema = z.object({ code: z.string().trim().min(1).max(128) })
const batchSchema = z.object({
  kind: z.enum(["points", "workflow"]),
  count: z.number().int().min(1).max(100),
  value: z.number().int().min(0).max(2_147_483_647).default(0),
  workflowIds: z.array(z.string()).max(100).default([]),
  maxUses: z.number().int().min(0).max(2_147_483_647).default(1),
  expiresAt: z.string().datetime({ offset: true }).nullable().optional(),
})

export function parseCdkeyRedeem(raw: unknown) {
  const parsed = redeemSchema.safeParse(raw)
  if (!parsed.success) throw new AppError("INVALID_PARAM")
  return parsed.data.code
}

export function parseCdkeyBatch(raw: unknown) {
  const parsed = batchSchema.safeParse(raw)
  if (!parsed.success) throw new AppError("INVALID_PARAM")
  const input = parsed.data
  const workflowIds = [...new Set(input.workflowIds.map(parseWorkflowId))].sort()
  if (
    (input.kind === "points" && (input.value <= 0 || workflowIds.length)) ||
    (input.kind === "workflow" && (input.value || !workflowIds.length))
  ) throw new AppError("INVALID_PARAM")
  return {
    ...input,
    workflowIds,
    expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
  }
}

export function toCdkeyRecord(row: Omit<CdkeyRecordDTO, "expiresAt" | "revokedAt"> & {
  expiresAt: Date | null
  revokedAt: Date | null
}): CdkeyRecordDTO {
  return {
    id: row.id,
    batchId: row.batchId,
    code: row.code,
    kind: row.kind,
    value: row.value,
    workflowIds: row.workflowIds,
    maxUses: row.maxUses,
    usedCount: row.usedCount,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  }
}

export function buildCdkeyCsv(rows: CdkeyRecordDTO[]) {
  const header = ["batchId", "code", "kind", "value", "workflowIds", "maxUses", "usedCount", "expiresAt", "revokedAt"]
  const body = rows.map((row) => [
    row.batchId, row.code, row.kind, row.value, row.workflowIds.join("|"),
    row.maxUses, row.usedCount, row.expiresAt ?? "", row.revokedAt ?? "",
  ])
  return "\uFEFF" + [header, ...body].map((cells) => cells.map((cell) => {
    const raw = String(cell)
    const safe = /^[=+\-@\t\r]/.test(raw) ? "'" + raw : raw
    return '"' + safe.replaceAll('"', '""') + '"'
  }).join(",")).join("\r\n") + "\r\n"
}

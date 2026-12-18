/**
 * 工作流步骤执行 BFF 协调器（T09）。
 * 将路由层与预扣/入队/失败回滚解耦，保持 app/api 路由文件极薄（< 80 行）。
 */
import {
  AppError,
  DEFAULT_IMAGE_POINTS,
  WORKFLOW_MESSAGE,
  WORKFLOW_RUN_MESSAGE,
  type AspectRatio,
  type ImageSize,
} from "@moto/shared"
import {
  buildModelCatalogFromRoutes,
  buildWorkflowRunDTO,
  calculateGeneratePoints,
  normalizePublicInputSlots,
  parseStoredRuntimeStates,
  resolveGenerateRoute,
  resolveRuntimeStepStates,
  transitionStepToFailed,
  transitionStepToRunning,
  type WorkflowStepGenerateInput,
} from "@moto/domain"
import {
  failWorkflowStepWithRefund,
  getPublishedSystemWorkflowById,
  listPublicModelRoutes,
  submitWorkflowStepAtomic,
} from "@moto/db"
import { enqueueWorkflowStepTask } from "./queue"

export async function dispatchWorkflowStepGenerate(params: {
  tenantId: string
  userId: string
  workflowId: string
  stepId: string
  input: WorkflowStepGenerateInput
  idemKey: string | null
}) {
  const wf = await getPublishedSystemWorkflowById(params.workflowId)
  if (!wf) throw new AppError("NOT_FOUND", WORKFLOW_MESSAGE.workflowNotFound)
  const step = wf.steps.find((s) => s.id === params.stepId)
  if (!step) throw new AppError("NOT_FOUND", WORKFLOW_RUN_MESSAGE.stepNotFound)
  if (step.stepKind === "manual") {
    throw new AppError("INVALID_PARAM", WORKFLOW_RUN_MESSAGE.manualStepUseUpload)
  }

  const catalog = buildModelCatalogFromRoutes(await listPublicModelRoutes())
  const matched = resolveGenerateRoute(catalog, step.modelId, step.modelRouteId)
  const pointsRequired = matched
    ? calculateGeneratePoints(matched.route, step.imageSize as ImageSize, step.generateCount)
    : DEFAULT_IMAGE_POINTS * step.generateCount

  const dagNodes = wf.steps.map((s) => ({
    id: s.id,
    dependsOn: s.dependsOn,
    inputSlots: normalizePublicInputSlots(s.inputSlots),
  }))
  const aspectRatio = (params.input.aspectRatio ?? step.aspectRatio) as AspectRatio

  const submitted = await submitWorkflowStepAtomic({
    tenantId: params.tenantId,
    userId: params.userId,
    workflowId: params.workflowId,
    stepId: params.stepId,
    workflowRunId: params.input.workflowRunId,
    workflowRunTitle: params.input.workflowRunTitle,
    routeId: step.modelRouteId,
    modelId: step.modelId,
    userPrompt: params.input.prompt,
    aspectRatio,
    imageSize: step.imageSize,
    generateCount: step.generateCount,
    userRefUrls: params.input.referenceUrls,
    pointsReserved: pointsRequired,
    idemKey: params.idemKey,
    initialStepStates: resolveRuntimeStepStates(dagNodes, {}),
    prepareTransition: (stored, taskId) => {
      try {
        const next = transitionStepToRunning(
          dagNodes,
          parseStoredRuntimeStates(stored),
          params.stepId,
          taskId,
        )
        return { ok: true, nextStepStates: next }
      } catch (err) {
        const code = err instanceof Error ? err.message : ""
        if (code === "STEP_LOCKED") return { ok: false, reason: "STEP_LOCKED" }
        if (code === "DUPLICATE_SUBMIT") return { ok: false, reason: "DUPLICATE_SUBMIT" }
        return { ok: false, reason: "STEP_NOT_FOUND" }
      }
    },
  })

  if (!submitted.ok) {
    if (submitted.reason === "RUN_NOT_FOUND") {
      throw new AppError("NOT_FOUND", WORKFLOW_RUN_MESSAGE.runNotFound)
    }
    if (submitted.reason === "STEP_NOT_FOUND") {
      throw new AppError("NOT_FOUND", WORKFLOW_RUN_MESSAGE.stepNotFound)
    }
    if (submitted.reason === "STEP_LOCKED") throw new AppError("STEP_LOCKED")
    if (submitted.reason === "DUPLICATE_SUBMIT") throw new AppError("DUPLICATE_SUBMIT")
    throw new AppError("INSUFFICIENT_POINTS")
  }

  if (!submitted.duplicate) {
    try {
      await enqueueWorkflowStepTask({
        kind: "workflow-step",
        taskId: submitted.task.id,
        tenantId: params.tenantId,
        userId: params.userId,
        workflowId: params.workflowId,
        stepId: params.stepId,
        workflowRunId: submitted.run.id,
        userPrompt: params.input.prompt,
        userRefUrls: params.input.referenceUrls,
        aspectRatio,
      })
    } catch {
      await failWorkflowStepWithRefund(
        params.tenantId,
        submitted.task.id,
        submitted.run.id,
        { terminalStatus: "failed", errorCode: "ENQUEUE_FAILED" },
        (stored) =>
          transitionStepToFailed(
            dagNodes,
            parseStoredRuntimeStates(stored),
            params.stepId,
            submitted.task.id,
            "failed",
            "ENQUEUE_FAILED",
          ),
      )
      throw new AppError("INTERNAL", WORKFLOW_RUN_MESSAGE.stepSubmitFailed)
    }
  }

  return {
    workflowRunId: submitted.run.id,
    run: buildWorkflowRunDTO(submitted.run, dagNodes),
    task: submitted.task,
    tasks: [submitted.task],
    assets: submitted.task.results,
    pointsBalance: submitted.availableAfter,
  }
}

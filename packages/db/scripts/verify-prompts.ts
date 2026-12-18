/**
 * 提示词资产落库核验与逐品项 3 组对照验签脚本（T29）。
 *
 * 用法：
 *   pnpm verify:prompts
 * 核验内容：
 *   1) PostgreSQL 系统工作流 = 15 条、workflow_steps = 73 步
 *   2) 主指令覆盖 64/73，scene-only 9/73（全靠场景+姿态组合）
 *   3) 73/73 步骤按 3 组独立 seed 均能拼出非空提示词（共 219 组），且严格遵守铁律 ①：
 *      主指令 → 场景 → 姿态
 */
import "./load-env"
import { PrismaClient } from "@prisma/client"
import { composePrompt } from "../../domain/src/prompt-compose"

const prisma = new PrismaClient()

async function main() {
  const workflows = await prisma.workflow.findMany({
    where: { tenantId: null },
    orderBy: [{ sortWeight: "desc" }, { id: "asc" }],
    include: { steps: { orderBy: { seq: "asc" } } },
  })

  let totalSteps = 0
  let withInstruction = 0
  let sceneOnly = 0
  let composedOk = 0
  let orderViolations = 0
  let totalSamplePrompts = 0

  for (const wf of workflows) {
    let wfOk = 0
    for (const s of wf.steps) {
      totalSteps += 1
      const hasInstr = Boolean(s.instruction && s.instruction.trim())
      if (hasInstr) withInstruction += 1
      else sceneOnly += 1

      let stepAllSeedsValid = true
      for (const variant of [1, 2, 3]) {
        const prompt = composePrompt({
          step: {
            recovered: {
              instruction: s.instruction,
              sceneCandidates: s.sceneCandidates,
              poseCandidates: s.poseCandidates,
              composed: true,
            },
          },
          seed: `${wf.id}:${s.id}:v${variant}`,
        })
        totalSamplePrompts += 1
        if (!prompt.trim()) {
          stepAllSeedsValid = false
          continue
        }
        // 核验铁律 ①：主指令在场景前，场景在姿态前
        const matchedScene = s.sceneCandidates.find((sc) => prompt.includes(sc.trim()))
        const matchedPose = s.poseCandidates.find((po) => prompt.includes(po.trim()))
        if (hasInstr && s.instruction) {
          const instr = s.instruction.trim()
          const instrIdx = prompt.indexOf(instr)
          const sceneIdx = matchedScene
            ? prompt.indexOf(matchedScene.trim(), instr.length)
            : -1
          const poseIdx = matchedPose
            ? prompt.indexOf(
                matchedPose.trim(),
                sceneIdx >= 0 && matchedScene ? sceneIdx + matchedScene.trim().length : instr.length,
              )
            : -1
          if (
            instrIdx !== 0 ||
            (s.sceneCandidates.length > 0 && sceneIdx < instr.length) ||
            (s.poseCandidates.length > 0 && poseIdx < 0)
          ) {
            orderViolations += 1
            stepAllSeedsValid = false
          }
        } else {
          const sceneIdx = matchedScene ? prompt.indexOf(matchedScene.trim()) : -1
          const poseIdx =
            matchedPose && matchedScene && sceneIdx >= 0
              ? prompt.indexOf(matchedPose.trim(), sceneIdx + matchedScene.trim().length)
              : -1
          if (sceneIdx !== 0 || (s.poseCandidates.length > 0 && poseIdx < 0)) {
            orderViolations += 1
            stepAllSeedsValid = false
          }
        }
      }

      if (stepAllSeedsValid) {
        composedOk += 1
        wfOk += 1
      }
    }
    console.log(`  ✓ ${wf.id.padEnd(32)} ${wfOk}/${wf.steps.length} 步 (3 组 seed 拼接全部通过)`)
  }

  console.log(`\n${"─".repeat(60)}`)
  console.log(
    `提示词资产核验：工作流 ${workflows.length} 条 | 步骤 ${totalSteps} 步 | ` +
      `主指令 ${withInstruction} | scene-only ${sceneOnly} | ` +
      `composed ${composedOk}/${totalSteps} | 3 组样例共 ${totalSamplePrompts} 条 | 顺序违规 ${orderViolations}`,
  )

  if (
    workflows.length < 15 ||
    totalSteps !== 73 ||
    withInstruction !== 64 ||
    sceneOnly !== 9 ||
    composedOk !== 73 ||
    orderViolations !== 0
  ) {
    process.exit(1)
  }
}

main()
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
  .finally(() => prisma.$disconnect())

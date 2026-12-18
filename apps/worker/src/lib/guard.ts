/**
 * Worker 内容安全前置守卫（T22）。
 * 在调用任何模型 Provider 上游之前对提示词做二次防线审核，命中违禁内容抛出不可重试 ProviderError。
 */
import {
  assertPromptSafe,
  checkPromptSafety,
  parseExtraBlockedTerms,
  resolveVisibleWatermarkFlag,
  type ContentSafetyResult,
} from "@moto/domain"
import { ProviderError } from "../providers/types"

export { assertPromptSafe, checkPromptSafety, parseExtraBlockedTerms, resolveVisibleWatermarkFlag }
export type { ContentSafetyResult }

/** Worker 上游提交前强制审核：命中敏感词直接阻断，不重试、不上游 */
export function guardPromptBeforeUpstream(prompt: string, negativePrompt?: string): void {
  const extra = parseExtraBlockedTerms()
  const mainCheck = checkPromptSafety(prompt, extra)
  if (!mainCheck.safe) {
    throw new ProviderError(
      "compliance",
      "CONTENT_BLOCKED",
      `Prompt blocked by content safety guard (${mainCheck.category ?? "policy"})`,
      false,
    )
  }
  if (negativePrompt) {
    const negCheck = checkPromptSafety(negativePrompt, extra)
    if (!negCheck.safe) {
      throw new ProviderError(
        "compliance",
        "CONTENT_BLOCKED",
        `Negative prompt blocked by content safety guard (${negCheck.category ?? "policy"})`,
        false,
      )
    }
  }
}

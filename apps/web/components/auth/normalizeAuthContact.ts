import { isValidContact } from "@moto/domain"

/** 保留输入框原文，校验、发码和提交统一使用大陆手机号的 11 位形式。 */
export function normalizeAuthContact(input: string): string {
  const value = input.trim()
  if (value.includes("@")) return value

  // 浏览器和通讯录可能使用不换行空格分组。只处理完整号码，不截取末尾数字。
  const formatted = value.replace(/[\u00a0\u202f]/g, " ")
  const match = /^(?:(?:\+86|0086)[ -]?)?(\d{3})[ -]?(\d{4})[ -]?(\d{4})$/.exec(formatted)
  if (!match) return value
  const phone = match.slice(1).join("")
  return isValidContact(phone) ? phone : value
}

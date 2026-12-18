import { describe, expect, it } from "vitest"
import { isVerificationContact, parseContact } from "@moto/domain"
import { normalizeAuthContact } from "../components/auth/normalizeAuthContact"

describe("用户表单的大陆手机号格式", () => {
  const phone = "13800000000"

  it.each([
    phone, "+8613800000000", " +86 138 0000 0000 ", "0086-138-0000-0000",
    "138 0000 0000", "138-0000-0000", "+86\u00a0138\u202f0000\u202f0000",
  ])("将 %s 用于同一账号的发码和后续提交", (input) => {
    const contact = normalizeAuthContact(input)
    expect(contact).toBe(phone)
    expect(isVerificationContact(contact)).toBe(true)
    expect(parseContact(contact)).toEqual({ phone })
    expect(normalizeAuthContact(contact)).toBe(contact)
  })

  it.each([
    "+861380000000", "+86138000000000", "+8612800000000", "+86138-0000-0000x",
    "+4413800000000", "+86+8613800000000", "138\t0000 0000", "138--0000-0000",
    "13800000000,13900000000", "a@example.com,b@example.com",
  ])("不把非法输入或其他国家的号码 %s 改成可用账号", (input) => {
    expect(normalizeAuthContact(input)).toBe(input)
    expect(isVerificationContact(normalizeAuthContact(input))).toBe(false)
  })

  it("保留带加号或数字前缀的邮箱", () => {
    for (const email of ["Demo+86@example.com", "+8613800000000@example.com"]) {
      expect(normalizeAuthContact(" " + email + " ")).toBe(email)
      expect(parseContact(normalizeAuthContact(email))).toEqual({ email: email.toLowerCase() })
    }
  })
})

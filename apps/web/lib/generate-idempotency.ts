interface GenerateSubmission {
  fingerprint: string
  idemKey: string
}

export function getGenerateSubmission(
  previous: GenerateSubmission | null,
  payload: object,
): GenerateSubmission {
  const fingerprint = JSON.stringify(payload)
  if (previous?.fingerprint === fingerprint) return previous

  // 内网 HTTP 部署也需要可用的随机键。
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  const idemKey = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
  return { fingerprint, idemKey }
}

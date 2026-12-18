import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"
import { AppError } from "@moto/shared"
import type { ObjectMethod, ObjectResponse, StorageDriver } from "./types"

function missingObject(error: unknown): boolean {
  return error instanceof Error && (error.name === "NoSuchKey" || error.name === "NotFound")
}

function makeS3Driver() {
  const bucket = process.env.S3_BUCKET?.trim()
  if (!bucket) throw new Error("STORAGE_DRIVER=s3 时必须配置 S3_BUCKET")
  const accessKeyId = process.env.S3_ACCESS_KEY_ID || process.env.S3_ACCESS_KEY
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY || process.env.S3_SECRET_KEY
  if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) throw new Error("S3 访问密钥与密钥正文必须成对配置")
  const endpoint = process.env.S3_ENDPOINT?.trim() || undefined
  const client = new S3Client({
    endpoint,
    region: process.env.S3_REGION || "us-east-1",
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === undefined
      ? Boolean(endpoint)
      : process.env.S3_FORCE_PATH_STYLE.toLowerCase() === "true",
    credentials: accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : undefined,
  })
  const object = (key: string) => ({ Bucket: bucket, Key: key })

  const driver: StorageDriver = {
    async putFile(key, data, contentType) {
      try {
        await client.send(new PutObjectCommand({ ...object(key), Body: data, ContentType: contentType }), {
          abortSignal: AbortSignal.timeout(30_000),
        })
      } catch {
        throw new AppError("UPSTREAM_ERROR")
      }
    },
    async getFile(key, maxBytes) {
      try {
        const response = await client.send(new GetObjectCommand(object(key)), {
          abortSignal: AbortSignal.timeout(30_000),
        })
        if (!response.Body) return null
        if (maxBytes !== undefined && (response.ContentLength ?? 0) > maxBytes) {
          await response.Body.transformToWebStream().cancel()
          return null
        }
        const data = Buffer.from(await response.Body.transformToByteArray())
        return maxBytes === undefined || data.length <= maxBytes ? data : null
      } catch (error) {
        if (missingObject(error)) return null
        throw new AppError("UPSTREAM_ERROR")
      }
    },
    async removeFile(key) {
      try {
        await client.send(new DeleteObjectCommand(object(key)), { abortSignal: AbortSignal.timeout(30_000) })
      } catch (error) {
        if (!missingObject(error)) throw new AppError("UPSTREAM_ERROR")
      }
    },
  }
  return {
    ...driver,
    signGetUrl(key: string, method: ObjectMethod) {
      const command = method === "HEAD" ? new HeadObjectCommand(object(key)) : new GetObjectCommand(object(key))
      return getSignedUrl(client, command, { expiresIn: 60 })
    },
  }
}

let driver: ReturnType<typeof makeS3Driver> | undefined

export function s3Driver() {
  return driver ??= makeS3Driver()
}

export async function readS3SignedObject(key: string, method: ObjectMethod): Promise<ObjectResponse | null> {
  try {
    // 桶签名仅用于服务端请求，禁止重定向或把签名发给客户端。
    const url = await s3Driver().signGetUrl(key, method)
    const response = await fetch(url, { method, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(30_000) })
    if (!response.ok) {
      const detail = method === "GET" && response.status === 404 ? await response.text() : ""
      if (method === "HEAD" || response.status !== 404) await response.body?.cancel()
      if (response.status === 404 && !detail.includes("<Code>NoSuchBucket</Code>")) return null
      throw new AppError("UPSTREAM_ERROR")
    }
    return {
      body: response.body,
      contentLength: response.headers.has("content-encoding") ? null : response.headers.get("content-length"),
    }
  } catch {
    throw new AppError("UPSTREAM_ERROR")
  }
}

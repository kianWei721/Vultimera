import { randomUUID } from "node:crypto"
import { existsSync } from "node:fs"
import { mkdir, readFile, realpath, rename, stat, unlink, writeFile } from "node:fs/promises"
import { dirname, resolve, sep } from "node:path"
import { AppError } from "@moto/shared"
import type { ObjectMethod, ObjectResponse, StorageDriver } from "./types"

function uploadRootDir(): string {
  if (process.env.LOCAL_UPLOAD_DIR) return resolve(process.env.LOCAL_UPLOAD_DIR)
  const cwd = process.cwd()
  const workspaceRoot = resolve(cwd, "../..")
  const base = existsSync(resolve(workspaceRoot, "pnpm-workspace.yaml")) ? workspaceRoot : cwd
  return resolve(base, ".local-uploads")
}

function isMissing(error: unknown): boolean {
  const { code } = error as NodeJS.ErrnoException
  return code === "ENOENT" || code === "ENOTDIR"
}

function objectPath(root: string, key: string): string {
  const path = resolve(root, key)
  if (!path.startsWith(root.endsWith(sep) ? root : root + sep)) throw new AppError("TENANT_FORBIDDEN")
  return path
}

async function existingObject(key: string): Promise<string | null> {
  try {
    const root = await realpath(uploadRootDir())
    const path = objectPath(root, key)
    // 禁止通过符号链接跨越租户对象路径。
    if (await realpath(path) !== path) throw new AppError("TENANT_FORBIDDEN")
    return path
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
}

export const localDriver: StorageDriver = {
  async putFile(key, data) {
    const dir = uploadRootDir()
    await mkdir(dir, { recursive: true })
    const path = objectPath(await realpath(dir), key)
    const parent = dirname(path)
    await mkdir(parent, { recursive: true })
    if (await realpath(parent) !== parent) throw new AppError("TENANT_FORBIDDEN")
    // 先写临时文件，再原子替换对象，避免读到半写入的文件或跟随目标符号链接。
    const pending = resolve(parent, `.${randomUUID()}.tmp`)
    try {
      await writeFile(pending, data, { flag: "wx" })
      await rename(pending, path)
    } finally {
      await unlink(pending).catch(() => {})
    }
  },

  async getFile(key, maxBytes) {
    const path = await existingObject(key)
    if (!path) return null
    try {
      const info = await stat(path)
      if (!info.isFile() || (maxBytes !== undefined && info.size > maxBytes)) return null
      const data = await readFile(path)
      return maxBytes === undefined || data.length <= maxBytes ? data : null
    } catch (error) {
      if (isMissing(error)) return null
      throw error
    }
  },

  async removeFile(key) {
    const path = await existingObject(key)
    if (!path) return
    try {
      await unlink(path)
    } catch (error) {
      if (!isMissing(error)) throw error
    }
  },
}

export async function readLocalObject(key: string, method: ObjectMethod): Promise<ObjectResponse | null> {
  if (method === "GET") {
    const data = await localDriver.getFile(key)
    return data ? { body: new Uint8Array(data), contentLength: String(data.length) } : null
  }
  const path = await existingObject(key)
  if (!path) return null
  try {
    const info = await stat(path)
    return info.isFile() ? { body: null, contentLength: String(info.size) } : null
  } catch (error) {
    if (isMissing(error)) return null
    throw error
  }
}

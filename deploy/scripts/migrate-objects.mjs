import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { lstat, opendir, realpath } from "node:fs/promises"
import { join, resolve, sep } from "node:path"
import { createInterface } from "node:readline"

const scopes = ["tenants/", "store/system/"]
const previewLimit = 20
// 与本地驱动写入后再原子改名的 .UUID.tmp 命名一致。
const temporaryFile = /^\..{8}-.{4}-.{4}-.{4}-.{12}\.tmp$/u
const temporaryPattern = ".????????-????-????-????-????????????.tmp"
const secrets = []

function print(message, write = console.log) {
  const safe = secrets.reduce((value, secret) => value.replaceAll(secret, "[已隐藏]"), message)
  write(safe)
}

function usage() {
  console.log(
    "用法：migrate-objects.sh [--from local|s3] [--prefix tenants/|store/system/]\n" +
    "  [ [--dry-run] [--delete] | --verify [--sample N] | --sample N ]\n" +
    "目标：MC_HOST_moto_dst 和 MOTO_TARGET_BUCKET\n" +
    "本地源：LOCAL_UPLOAD_DIR（默认 .local-uploads）；旧桶源：MC_HOST_moto_src 和 MOTO_SOURCE_BUCKET",
  )
}

function parse(args) {
  const options = { from: "local", prefixes: scopes, sample: 0 }
  const seen = new Set()
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]
    if (seen.has(flag)) throw new Error("选项重复")
    seen.add(flag)
    switch (flag) {
      case "--from":
        options.from = args[++i]
        if (options.from !== "local" && options.from !== "s3") throw new Error("--from 只接受 local 或 s3")
        break
      case "--prefix": {
        const prefix = args[++i]
        if (!scopes.includes(prefix)) throw new Error("--prefix 只接受 tenants/ 或 store/system/")
        options.prefixes = [prefix]
        break
      }
      case "--sample": {
        const count = args[++i]
        if (!/^[1-9]\d*$/.test(count ?? "") || !Number.isSafeInteger(Number(count))) {
          throw new Error("--sample 需要正整数")
        }
        options.sample = Number(count)
        break
      }
      case "--dry-run": options.dryRun = true; break
      case "--verify": options.verify = true; break
      case "--delete": options.delete = true; break
      default: throw new Error("未知选项")
    }
  }
  if ((options.verify || options.sample) && (options.dryRun || options.delete)) {
    throw new Error("--verify/--sample 不可与 --dry-run/--delete 同用")
  }
  return options
}

function bucket(alias, bucketVariable) {
  const variable = "MC_HOST_" + alias
  const raw = process.env[variable]
  if (!raw) throw new Error("缺少 " + variable)
  secrets.push(raw)
  let url
  try {
    url = new URL(raw)
    for (const secret of [url.username, url.password]) {
      if (secret) secrets.push(secret, decodeURIComponent(secret))
    }
  } catch {
    throw new Error(variable + " 必须是合法的 HTTP(S) URL")
  }
  if (!["http:", "https:"].includes(url.protocol) || !url.username || !url.password ||
      url.pathname !== "/" || url.search || url.hash) {
    throw new Error(variable + " 须包含凭据和端点，端点应为服务根地址")
  }
  const name = process.env[bucketVariable]
  if (!name || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(name) || name.includes("..")) {
    throw new Error("缺少合法的桶名：" + bucketVariable)
  }
  return { path: alias + "/" + name, name, endpoint: url.origin }
}

async function mc(args, onRecord = () => {}) {
  const child = spawn("mc", ["--json", "--no-color", ...args], {
    stdio: ["ignore", "pipe", "ignore"],
    windowsHide: true,
  })
  const result = new Promise((done) => {
    child.once("error", () => done(null))
    child.once("close", done)
  })
  let failure
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  for await (const line of lines) {
    if (!line.trim() || failure) continue
    try {
      const row = JSON.parse(line)
      if (row.status !== "success") {
        const code = row.error?.cause?.error?.Code
        throw new Error(typeof code === "string" && /^[A-Za-z0-9]{1,50}$/.test(code) ? code : "客户端报告失败")
      }
      onRecord(row)
    } catch (error) {
      failure = error instanceof SyntaxError ? "输出不是有效 JSON" : error.message
    }
  }
  const status = await result
  // 原始诊断可能带签名 URL，只输出经过选择的错误信息。
  if (status !== 0 || failure) {
    const reason = failure || (status === null ? "未能启动客户端" : "退出码 " + status)
    throw new Error("mc " + args[0] + " 失败：" + reason)
  }
}

function validateKey(key) {
  if (typeof key !== "string" || /[\x00-\x1f\x7f\\]/.test(key) ||
      key.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new Error("对象键含有不支持的路径段或字符")
  }
}

async function remoteKeys(location, prefix) {
  const keys = new Map()
  await mc(["ls", "--recursive", location.path + "/" + prefix], (row) => {
    if (row.type !== "file" || !Number.isSafeInteger(row.size) || row.size < 0) {
      throw new Error("清单含有无法核验的对象记录")
    }
    validateKey(row.key)
    const key = prefix + row.key
    if (keys.has(key)) throw new Error("清单包含重复对象键")
    keys.set(key, row.size)
  })
  return { keys, present: true }
}

async function localFolder(directory, prefix) {
  let folder = directory
  for (const segment of prefix.slice(0, -1).split("/")) {
    folder = join(folder, segment)
    const info = await lstat(folder).catch((error) => {
      if (error.code === "ENOENT") return null
      throw error
    })
    if (!info) return null
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("源前缀必须指向实际目录：" + prefix)
  }
  return folder
}

async function localPrefix(directory, prefix) {
  const folder = await localFolder(directory, prefix)
  const keys = new Map()
  if (!folder) return { keys, present: false }
  async function walk(path, parentKey) {
    for await (const entry of await opendir(path)) {
      const key = parentKey + entry.name
      const entryPath = join(path, entry.name)
      if (entry.isFile() && temporaryFile.test(entry.name)) continue
      validateKey(key)
      if (entry.isDirectory()) await walk(entryPath, key + "/")
      else if (entry.isFile()) {
        // 首次全量允许源文件正在写入，末次停写后的校验会捕获遗漏。
        const info = await lstat(entryPath).catch((error) => {
          if (error.code === "ENOENT") return null
          throw error
        })
        if (info && !info.isFile()) throw new Error("源对象在扫描时变为非普通文件：" + key)
        if (info) keys.set(key, info.size)
      } else throw new Error("源目录只允许普通文件和目录：" + key)
    }
  }
  await walk(folder, prefix)
  return { keys, present: true }
}

function differences(source, target) {
  return {
    missing: [...source.keys()].filter((key) => !target.has(key)).sort(),
    extra: [...target.keys()].filter((key) => !source.has(key)).sort(),
  }
}

function showDifferences(prefix, { missing, extra }, showAllExtra) {
  print(prefix + " 缺失 " + missing.length + " / 多余 " + extra.length)
  for (const key of missing.slice(0, previewLimit)) print("  缺失 " + key)
  for (const key of showAllExtra ? extra : extra.slice(0, previewLimit)) print("  多余 " + key)
}

function sampleKeys(keys, count) {
  const sorted = [...keys].sort()
  const size = Math.min(sorted.length, count)
  if (!size) return []
  const positions = Math.min(size, 5)
  const selected = new Set(Array.from({ length: positions }, (_, i) => (
    Math.floor(i * (sorted.length - 1) / Math.max(1, positions - 1))
  )))
  if (selected.size < size) {
    const random = sorted.flatMap((key, i) => selected.has(i) ? [] : [
      [createHash("sha256").update("motoidea-n15\0").update(key).digest("hex"), i],
    ])
    random.sort(([a], [b]) => a < b ? -1 : Number(a > b))
    for (const [, i] of random.slice(0, size - selected.size)) selected.add(i)
  }
  return [...selected].sort((a, b) => a - b).map((i) => sorted[i])
}

async function head(location, key) {
  let size
  await mc(["stat", "--no-list", location.path + "/" + key], (row) => {
    if (size !== undefined || row.type !== "file" || !Number.isSafeInteger(row.size) || row.size < 0) {
      throw new Error("无法从 HEAD 读取对象长度")
    }
    size = row.size
  })
  if (size === undefined) throw new Error("HEAD 未返回对象长度")
  return size
}

async function verifySample(plans, count, source, target) {
  const origin = new Map(plans.flatMap(({ src }) => [...src.keys]))
  const sample = sampleKeys(origin.keys(), count)
  let failed = 0
  for (const key of sample) {
    try {
      const expected = source ? await head(source, key) : origin.get(key)
      const actual = await head(target, key)
      if (actual !== expected) {
        failed++
        print("  长度不符 " + key + "：源 " + expected + " B / 目标 " + actual + " B")
      } else print("  HEAD 200 " + key + "：ContentLength " + actual + " B")
    } catch (error) {
      failed++
      print("  HEAD 失败 " + key + "：" + error.message)
    }
  }
  print("抽样通过 " + (sample.length - failed) + " / 失败 " + failed + " / 共 " + sample.length)
  return failed === 0
}

async function confirmDeletion(plans, target) {
  const extras = plans.reduce((sum, plan) => sum + plan.diff.extra.length, 0)
  if (!extras) return
  if (plans.some(({ src, diff }) => !src.present && diff.extra.length)) {
    throw new Error("存在缺失的本地源前缀目录，拒绝按空目录删除。确认挂载后建立预期的空目录再重试")
  }
  if (!process.stdin.isTTY || !process.stderr.isTTY) throw new Error("--delete 需要在终端中进行二次确认")
  const expected = "DELETE " + target.name + " " + extras
  const prompt = createInterface({ input: process.stdin, output: process.stderr, terminal: false })
  print("目标桶将删除已列出的 " + extras + " 个多余对象。确认请输入 " + expected, console.error)
  try {
    for await (const answer of prompt) {
      if (answer === expected) return
      break
    }
    throw new Error("取消删除，目标未变更")
  } finally {
    prompt.close()
  }
}

async function main() {
  const args = process.argv.slice(2)
  if (args.length === 1 && args[0] === "--help") return usage()
  const options = parse(args)
  const target = bucket("moto_dst", "MOTO_TARGET_BUCKET")
  const source = options.from === "s3" ? bucket("moto_src", "MOTO_SOURCE_BUCKET") : null
  if (source && source.endpoint === target.endpoint && source.name === target.name) {
    throw new Error("源桶与目标桶相同")
  }
  const localDir = source ? null : await realpath(resolve(process.env.LOCAL_UPLOAD_DIR || ".local-uploads"))
  if (localDir && !(await lstat(localDir)).isDirectory()) throw new Error("本地上传根路径不是目录")

  async function collect(prefix) {
    const src = source ? await remoteKeys(source, prefix) : await localPrefix(localDir, prefix)
    const dst = await remoteKeys(target, prefix)
    return { prefix, src, dst, diff: differences(src.keys, dst.keys) }
  }

  const before = []
  for (const prefix of options.prefixes) before.push(await collect(prefix))
  if (localDir && before.every(({ src }) => !src.present)) {
    const other = scopes.find((prefix) => !options.prefixes.includes(prefix))
    if (!other || !await localFolder(localDir, other)) {
      throw new Error("本地源不含任何迁移前缀，请检查 LOCAL_UPLOAD_DIR 与源卷挂载")
    }
  }
  for (const { prefix, src, diff } of before) {
    if (!src.present) print(prefix + " 本地目录不存在，按空前缀比较")
    showDifferences(prefix, diff, options.delete)
  }
  if (options.verify || options.sample) {
    const same = before.every(({ diff }) => !diff.missing.length && !diff.extra.length)
    const sampled = !options.sample || await verifySample(before, options.sample, source, target)
    if ((options.verify && !same) || !sampled) process.exitCode = 1
    return
  }

  if (options.delete && !options.dryRun) await confirmDeletion(before, target)
  for (const { prefix, src, dst, diff } of before) {
    if (!src.present || !src.keys.size) {
      print(prefix + " 源前缀无对象，新增 0")
      continue
    }
    const origin = source ? source.path + "/" + prefix : join(localDir, prefix) + sep
    const dest = target.path + "/" + prefix
    const flags = options.dryRun ? ["--dry-run"] : []
    if (!source) flags.push("--exclude", temporaryPattern, "--exclude", "*/" + temporaryPattern)
    await mc(["mirror", "--overwrite", ...flags, origin, dest])
    if (options.dryRun) {
      const differentSize = [...src.keys].filter(([key, size]) => dst.keys.has(key) && dst.keys.get(key) !== size).length
      print(prefix + " 计划新增 " + diff.missing.length + " / 同键长度不同 " + differentSize)
    } else {
      const after = await remoteKeys(target, prefix)
      const added = diff.missing.filter((key) => after.keys.has(key)).length
      print(prefix + " 新增 " + added)
    }
  }

  if (!options.delete) return
  if (options.dryRun) {
    for (const { prefix, diff } of before) print(prefix + " 计划删除 " + diff.extra.length + "，目标未变更")
    return
  }
  const current = []
  for (const prefix of options.prefixes) current.push(await collect(prefix))
  for (const plan of current) {
    const approved = new Set(before.find(({ prefix }) => prefix === plan.prefix).diff.extra)
    if (plan.diff.missing.length || plan.diff.extra.some((key) => !approved.has(key)) ||
        (!plan.src.present && plan.diff.extra.length)) {
      throw new Error("确认后源或目标清单变化，或存在未复制对象。未执行删除，请停止写入后重新确认")
    }
  }
  for (const { prefix, diff } of current) {
    // 只删除已经确认的单个键；禁止递归删除与隐式清理整个前缀。
    for (const key of diff.extra) await mc(["rm", target.path + "/" + key])
    print(prefix + " 已删除 " + diff.extra.length)
  }
}

try {
  await main()
} catch (error) {
  print(error.message, console.error)
  process.exitCode = 1
}

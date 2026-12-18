import { z } from "zod"
import { ADMIN_STORE_COPY as COPY, AppError, DEFAULT_STORE_BASE_POINTS, ERROR_MESSAGE, STORE_CATEGORY_IDS } from "@moto/shared"

const intMax = 2147483647
const nonNegativeInt = z.number().int().min(0).max(intMax)
const category = z.enum(STORE_CATEGORY_IDS)
const id = z.string().uuid()
const cover = z.string().trim().max(2048).refine((value) => {
  if (/\s|\\/.test(value)) return false
  if (value.startsWith("/")) return !value.startsWith("//")
  try {
    return new URL(value).protocol === "https:"
  } catch {
    return false
  }
}, COPY.invalidCover).nullable()

const fields = z.object({
  title: z.string().trim().min(1).max(200),
  categoryId: category,
  description: z.string().trim().max(2000).nullable(),
  coverUrl: cover,
  baseAssetCount: nonNegativeInt,
  proAssetCount: nonNegativeInt,
  basePoints: z.number().int().min(1, COPY.positiveBasePrice).max(intMax),
  proPoints: nonNegativeInt,
  enabled: z.boolean(),
})

const list = z.object({
  category: category.optional(),
  search: z.string().trim().max(64).regex(/^[a-z0-9-]*$/i).optional(),
})

const create = fields.extend({
  code: z.string().trim().toUpperCase().regex(/^[A-Z]\d{3}$/, COPY.invalidCode),
  description: fields.shape.description.default(null),
  coverUrl: fields.shape.coverUrl.default(null),
  baseAssetCount: fields.shape.baseAssetCount.default(0),
  proAssetCount: fields.shape.proAssetCount.default(0),
  basePoints: fields.shape.basePoints.default(DEFAULT_STORE_BASE_POINTS),
  proPoints: fields.shape.proPoints.default(0),
  enabled: fields.shape.enabled.default(false),
}).strict()

const patch = fields.partial().strict().refine((value) => Object.keys(value).length > 0)

function parse<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, input: unknown): T {
  const result = schema.safeParse(input, { errorMap: () => ({ message: ERROR_MESSAGE.INVALID_PARAM }) })
  if (!result.success) throw new AppError("INVALID_PARAM", result.error.issues[0]?.message)
  return result.data
}

export const parseAdminProductId = (value: unknown) => parse(id, value)
export const parseAdminProductList = (value: unknown) => parse(list, value)
export const parseAdminProductCreate = (value: unknown) => parse(create, value)
export const parseAdminProductPatch = (value: unknown) => parse(patch, value)

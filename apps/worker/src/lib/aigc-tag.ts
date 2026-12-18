/**
 * Worker 产出图 AIGC 隐式标识（EXIF/XMP/PNG tEXt）写入工具（T22）。
 */
export {
  buildAigcPayload,
  buildAigcXmpPacket,
  embedAigcMetadata,
  extractAigcMetadata,
  type AigcPayload,
  type AigcTagInput,
} from "@moto/domain"

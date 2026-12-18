export interface StorageDriver {
  putFile(key: string, data: Buffer, contentType: string): Promise<void>
  getFile(key: string, maxBytes?: number): Promise<Buffer | null>
  removeFile(key: string): Promise<void>
}

export type ObjectMethod = "GET" | "HEAD"

export interface ObjectResponse {
  body: Uint8Array<ArrayBuffer> | ReadableStream<Uint8Array<ArrayBuffer>> | null
  contentLength: string | null
}

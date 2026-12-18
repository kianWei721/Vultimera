import { redirect } from "next/navigation"

/** 根路径一律进生成台（对齐实测：/ → 307 → /generate） */
export default function Home() {
  redirect("/generate")
}

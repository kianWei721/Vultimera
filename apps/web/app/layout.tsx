import type { Metadata } from "next"
import "./globals.css"

export const metadata: Metadata = {
  title: "Vultimera · 医美 AI 影像工作台",
  description: "Vultimera 临床级医美 AI 影像工作台",
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" className="h-full antialiased">
      <body className="h-full bg-[#060D1A] text-[#F1F5F9] selection:bg-[#38BDF8]/25 selection:text-white">
        {children}
      </body>
    </html>
  )
}

"use client"

import Link from "next/link"
import { useSelectedLayoutSegment } from "next/navigation"
import { Suspense, useEffect, useRef, useState, type ReactNode } from "react"
import { AUTH_UI_COPY } from "@moto/shared"
import { authCopy, AuthLocaleContext, policyHref, policyPaths, type AuthLocale } from "@/components/auth/authCopy"
import { LOGIN_MARK_SRC } from "@/components/ui/VultimeraLogo"
import { RecoveryLoginLink } from "@/components/auth/RecoveryLoginLink"
import { createScan, scanRegion, scene } from "./portraitScan"
import { createWater } from "./crystalWater"
import styles from "./auth.module.css"

function Portrait({ locale }: { locale: AuthLocale }) {
  const photo = useRef<HTMLImageElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const water = useRef<HTMLCanvasElement>(null)
  const phase = useRef(0.0125)
  const [compact, setCompact] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const image = photo.current!
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)")
    const desktop = window.matchMedia("(min-width: 960px)")
    const syncMotion = () => setPlaying(!motion.matches)
    const syncPhoto = () => {
      setCompact(!desktop.matches)
      const drawable = water.current?.getContext("2d") || (desktop.matches && canvas.current?.getContext("2d"))
      setReady(image.complete && image.naturalWidth > 0 && Boolean(drawable))
    }
    syncMotion()
    syncPhoto()
    motion.addEventListener("change", syncMotion)
    desktop.addEventListener("change", syncPhoto)
    image.addEventListener("load", syncPhoto)
    return () => {
      motion.removeEventListener("change", syncMotion)
      desktop.removeEventListener("change", syncPhoto)
      image.removeEventListener("load", syncPhoto)
    }
  }, [])

  useEffect(() => {
    if (!ready || !playing) return
    const layer = canvas.current!
    const liquid = water.current!
    const scan = compact ? null : createScan(layer)
    const flow = createWater(liquid, photo.current!, compact)
    if (!scan && !flow) return

    // 水珠和流体每 11.6 秒循环，原有扫描在同一时钟上完成两趟。
    let frame = 0
    let last = 0
    const tick = (now: number) => {
      if (now - last >= (compact ? 40 : 25)) {
        if (last) phase.current = (phase.current + Math.min(now - last, 100) / 11600) % 1
        last = now
        flow?.(phase.current)
        scan?.((phase.current * 2) % 1)
      }
      frame = requestAnimationFrame(tick)
    }
    const syncVisibility = () => {
      cancelAnimationFrame(frame)
      last = 0
      if (!document.hidden) frame = requestAnimationFrame(tick)
    }
    syncVisibility()
    document.addEventListener("visibilitychange", syncVisibility)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener("visibilitychange", syncVisibility)
      if (scan) layer.getContext("2d")?.clearRect(0, 0, layer.width, layer.height)
      if (flow) liquid.getContext("2d")?.clearRect(0, 0, scene.width, scene.height)
    }
  }, [ready, playing, compact])

  const label = playing ? authCopy[locale].pauseLoginMotion : authCopy[locale].playLoginMotion
  return (
    <div className={styles.backdrop}>
      <div className={styles.scene}>
        <img ref={photo} src="/vultimera/crystal.svg" width={scene.width} height={scene.height}
          fetchPriority="high" alt="" />
        <canvas ref={water} className={styles.water} aria-hidden="true" />
        <canvas
          ref={canvas}
          className={styles.scan}
          aria-hidden="true"
          width={scanRegion.width}
          height={scanRegion.height}
          style={{
            left: `${scanRegion.x / scene.width * 100}%`, top: `${scanRegion.y / scene.height * 100}%`,
            width: `${scanRegion.width / scene.width * 100}%`, height: `${scanRegion.height / scene.height * 100}%`,
          }}
        />
      </div>
      {ready && (
        <button type="button" className={styles.control} onClick={() => setPlaying(!playing)}
          aria-label={label} title={label}>
          <svg width="15" height="15" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
            <path d={playing ? "M4 2h3v14H4zM11 2h3v14h-3z" : "M4 2l11 7-11 7z"} />
          </svg>
        </button>
      )}
    </div>
  )
}

export default function AuthLayout({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<AuthLocale>("zh-CN")
  // 路径租户入口会重写 URL，标题和页脚以实际渲染的子路由为准。
  const segment = useSelectedLayoutSegment()
  const registering = segment === "register"
  const recovering = segment === "forgot-password"
  const reading = policyPaths.some((path) => path === segment)
  const copy = authCopy[locale]
  const [heading, subtitle] = recovering
    ? [copy.recoveryHeading, copy.recoverySubtitle]
    : registering ? [copy.registerWelcome, copy.registerWorkspace] : [copy.loginWelcome, copy.loginWorkspace]

  useEffect(() => {
    if (!reading) return
    const readLanguage = () => {
      setLocale(new URLSearchParams(window.location.search).get("lang") === "en" ? "en" : "zh-CN")
    }
    readLanguage()
    window.addEventListener("popstate", readLanguage)
    return () => window.removeEventListener("popstate", readLanguage)
  }, [reading])

  function changeLanguage(next: AuthLocale) {
    setLocale(next)
    if (reading) {
      const url = new URL(window.location.href)
      if (next === "en") url.searchParams.set("lang", next)
      else url.searchParams.delete("lang")
      window.history.replaceState(null, "", url)
    }
  }

  const content = <Suspense fallback={null}>{children}</Suspense>
  const logo = (
    <>
      <img src={LOGIN_MARK_SRC} alt="" width={86} height={64} />
      <span>{AUTH_UI_COPY.brand}</span>
    </>
  )
  return (
    <main className={styles.page} lang={locale} data-reading={reading || undefined}>
      <header className={styles.header}>
        {recovering ? (
          <Suspense fallback={<span className={styles.brand}>{logo}</span>}>
            <RecoveryLoginLink className={styles.brand}>{logo}</RecoveryLoginLink>
          </Suspense>
        ) : <Link href="/login" className={styles.brand}>{logo}</Link>}
        <label className={styles.language}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="10.4" />
            <ellipse cx="12" cy="12" rx="4.2" ry="10.4" />
            <path d="M2.5 7.5q9.5 3 19 0M2.5 16.5q9.5-3 19 0" />
          </svg>
          <span>{locale === "en" ? "English" : AUTH_UI_COPY.simplifiedChinese}</span>
          <svg viewBox="0 0 18 12" aria-hidden="true"><path d="m2 2 7 7 7-7" /></svg>
          <select value={locale} onChange={(event) => changeLanguage(event.target.value === "en" ? "en" : "zh-CN")}
            aria-label={copy.loginLanguage}>
            <option lang="zh-CN" value="zh-CN">{AUTH_UI_COPY.simplifiedChinese}</option>
            <option lang="en" value="en">English</option>
          </select>
        </label>
      </header>

      <Portrait locale={locale} />
      <AuthLocaleContext.Provider value={locale}>
        {reading ? content : (
          <div className={styles.column} data-register={registering || undefined}>
            <section className={styles.panel} aria-labelledby="auth-title" data-recovery={recovering || undefined}>
              <h1 id="auth-title">{heading}</h1>
              <p className={styles.subtitle}>{subtitle}</p>
              {content}
            </section>
            {!registering && (
              <footer className={styles.footer}>
                <Link href={policyHref("terms", locale)} target="_blank" prefetch={false}>{copy.footerTerms}</Link>
                <Link href={policyHref("privacy", locale)} target="_blank" prefetch={false}>{copy.footerPrivacy}</Link>
              </footer>
            )}
          </div>
        )}
      </AuthLocaleContext.Provider>

      <div className={styles.slogan}>
        {locale === "zh-CN" && <p>{AUTH_UI_COPY.heroSlogan}</p>}
        <p lang="en">{AUTH_UI_COPY.heroSloganEn}</p>
      </div>
    </main>
  )
}

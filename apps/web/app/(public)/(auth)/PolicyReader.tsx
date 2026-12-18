"use client"

import Link from "next/link"
import { useContext, useRef } from "react"
import { AuthLocaleContext, policyHref, policyPaths, type PolicyPath } from "@/components/auth/authCopy"
import { policyCopy } from "./policyCopy"
import auth from "./auth.module.css"
import styles from "./policy.module.css"

const references = {
  terms: "https://www.cac.gov.cn/2023-07/13/c_1690898327029107.htm",
  privacy: "https://www.cac.gov.cn/2021-08/20/c_1631050028355286.htm",
  "ai-guidelines": "https://www.cac.gov.cn/2025-03/14/c_1743654684782215.htm",
}

function numberOf(index: number) {
  return String(index + 1).padStart(2, "0")
}

export function PolicyReader({ path }: { path: PolicyPath }) {
  const locale = useContext(AuthLocaleContext)
  const copy = policyCopy[locale]
  const policy = copy[path]
  const reader = useRef<HTMLElement>(null)

  function goToSection(id: string) {
    const heading = document.getElementById(id)
    heading?.focus({ preventScroll: true })
    heading?.scrollIntoView({ block: "start" })
  }

  function backToTop() {
    reader.current?.scrollTo(0, 0)
    window.scrollTo(0, 0)
    reader.current?.focus({ preventScroll: true })
  }

  return (
    <div className={`${auth.panel} ${styles.paper}`}>
      <nav className={styles.navigation} aria-label={copy.navigation}>
        {policyPaths.map((key) => (
          <Link key={key} href={policyHref(key, locale)} aria-current={path === key ? "page" : undefined}>
            {copy[key].title}
          </Link>
        ))}
        <label className={styles.contents}>
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M7 4h11M7 10h11M7 16h11M2 4h.5M2 10h.5M2 16h.5" />
          </svg>
          <span>{copy.contents}</span>
          <select aria-label={copy.contents} value="" onChange={(event) => goToSection(event.target.value)}>
            <option disabled value="">{copy.contents}</option>
            {policy.sections.map((section, i) => (
              <option key={i} value={`section-${i}`}>{numberOf(i)}　{section.title}</option>
            ))}
          </select>
        </label>
      </nav>

      <article ref={reader} tabIndex={0} aria-labelledby="policy-heading" className={styles.article}>
        <div className={styles.title}>
          <h1 id="policy-heading">{policy.title}</h1>
          <span>{copy.draft}</span>
        </div>
        <p className={styles.intro}>{policy.intro}</p>
        {policy.sections.map((section, i) => (
          <section key={i} className={styles.section}>
            <h2 id={`section-${i}`} tabIndex={-1}>
              <span aria-hidden="true">{numberOf(i)}</span>
              {section.title}
            </h2>
            <p>{section.text}</p>
          </section>
        ))}
        <div className={styles.reference}>
          {copy.reference}
          <a href={references[path]} target="_blank" rel="noopener noreferrer">
            {policy.reference}
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 12 12 4M4 4h8v8" /></svg>
          </a>
        </div>
      </article>

      <footer className={styles.actions}>
        <Link href="/login">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M17 10H3m6-6-6 6 6 6" /></svg>
          {copy.login}
        </Link>
        <button type="button" onClick={backToTop}>
          {copy.top}
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 17V3m-6 6 6-6 6 6" /></svg>
        </button>
      </footer>
    </div>
  )
}

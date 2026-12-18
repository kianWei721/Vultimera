import type { SVGProps } from "react"

export function UserIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path d="M12 12.2a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" stroke="currentColor" strokeWidth="1.8" />
      <path d="M4.8 20.1a7.2 7.2 0 0 1 14.4 0" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
    </svg>
  )
}

export function ContactIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M8.2 3.6h7.6a1.8 1.8 0 0 1 1.8 1.8v13.2a1.8 1.8 0 0 1-1.8 1.8H8.2a1.8 1.8 0 0 1-1.8-1.8V5.4a1.8 1.8 0 0 1 1.8-1.8Z"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path d="M10.4 17.3h3.2" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
    </svg>
  )
}

export function LockIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M7 10.4h10a1.8 1.8 0 0 1 1.8 1.8v5.2a1.8 1.8 0 0 1-1.8 1.8H7a1.8 1.8 0 0 1-1.8-1.8v-5.2A1.8 1.8 0 0 1 7 10.4Z"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path d="M8.6 10.4V8.1a3.4 3.4 0 0 1 6.8 0v2.3" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  )
}

export function EyeIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M3.8 12s3-5.1 8.2-5.1S20.2 12 20.2 12s-3 5.1-8.2 5.1S3.8 12 3.8 12Z"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.8"
      />
      <path d="M12 14.4a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8Z" stroke="currentColor" strokeWidth="1.8" />
    </svg>
  )
}

export function EyeOffIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M4.2 4.2 19.8 19.8M9.9 9.9a3 3 0 0 0 4.2 4.2M6.4 7.7C4.8 9 3.8 10.8 3.8 12c0 0 3 5.1 8.2 5.1 1.7 0 3.2-.5 4.5-1.2M10.4 7c.5-.1 1-.1 1.6-.1 5.2 0 8.2 5.1 8.2 5.1-.5.9-1.3 2-2.4 3"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.8"
      />
    </svg>
  )
}

export function ShieldCheckIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M12 3.4 18.2 6v5.2c0 4-2.4 7.5-6.2 9.4-3.8-1.9-6.2-5.4-6.2-9.4V6L12 3.4Z"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.8"
      />
      <path d="m9.4 12.1 1.8 1.8 3.7-4" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
    </svg>
  )
}

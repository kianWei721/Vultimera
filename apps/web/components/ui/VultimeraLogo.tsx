import { AUTH_UI_COPY } from "@moto/shared"

export const LOGIN_MARK_SRC = "/vultimera/crystal-mark.svg"
export const BRAND_LOGO_SRC: string | null = LOGIN_MARK_SRC

export interface VultimeraLogoProps {
  size?: number
  showName?: boolean
  showSubtitle?: boolean
  logoSrc?: string | null
  className?: string
  nameClassName?: string
}

/** Vultimera 精密冰川青切面几何徽标（支持外部素材无缝替换） */
export function VultimeraLogo({
  size = 20,
  showName = true,
  showSubtitle = false,
  logoSrc = BRAND_LOGO_SRC,
  className = "",
  nameClassName = "",
}: VultimeraLogoProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <img
        src={logoSrc || LOGIN_MARK_SRC}
        alt={showName ? "" : AUTH_UI_COPY.brand}
        width={size}
        height={size}
        className="shrink-0 object-contain"
        style={{ width: size, height: size }}
      />

      {showName ? (
        <span className="flex flex-col leading-tight">
          <span className={`text-sm font-semibold tracking-[0.04em] text-[#F1F5F9] ${nameClassName}`}>
            {AUTH_UI_COPY.brand}
          </span>
          {showSubtitle ? (
            <span className="text-[11px] text-[#94A3B8]">{AUTH_UI_COPY.brandTagline}</span>
          ) : null}
        </span>
      ) : null}
    </span>
  )
}

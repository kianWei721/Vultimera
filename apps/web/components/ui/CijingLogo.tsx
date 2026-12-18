import { VultimeraLogo, type VultimeraLogoProps } from "./VultimeraLogo"

interface CijingLogoProps extends Omit<VultimeraLogoProps, "showName"> {
  inverted?: boolean
}

/** 兼容入口：已统一指向 VultimeraLogo，保留外部导入接口不变 */
export function CijingLogo({ size = 24, showSubtitle = false, logoSrc, className }: CijingLogoProps) {
  return <VultimeraLogo size={size} showName showSubtitle={showSubtitle} logoSrc={logoSrc} className={className} />
}

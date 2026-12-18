/**
 * 16 套医美视觉生成工作台预设模板（T29，PRD §11 #29）。
 * 工作台的本地模板。
 */
import type { AspectRatio } from "@moto/shared"

export interface PromptTemplatePreset {
  id: string
  label: string
  category: string
  aspectRatio: AspectRatio
  prompt: string
}

export const DEFAULT_PROMPT_TEMPLATES: readonly PromptTemplatePreset[] = [
  {
    id: "tpl-nose-refine",
    label: "鼻部精雕写实棚拍",
    category: "鼻部",
    aspectRatio: "3:4",
    prompt: "自然柔和棚拍光，高清写实人像，立体流畅鼻梁与精致鼻尖过渡，真实皮肤纹理与细腻毛孔质感",
  },
  {
    id: "tpl-eyelid-fan",
    label: "自然开扇双眼皮特写",
    category: "眼部",
    aspectRatio: "3:4",
    prompt: "柔光近景面部人像，自然开扇形双眼皮折痕流畅，眼神清澈灵动，肤质通透无过度磨皮",
  },
  {
    id: "tpl-eye-repair",
    label: "眼周年轻化修复质感",
    category: "眼部",
    aspectRatio: "3:4",
    prompt: "专业诊室柔和自然窗光，眼周紧致平滑无泪沟阴影，保留自然微笑神态与真实肌肤细节",
  },
  {
    id: "tpl-facelift-contour",
    label: "面部提拉紧致轮廓",
    category: "提升",
    aspectRatio: "3:4",
    prompt: "中近景轻熟龄女性肖像，清晰利落的下颌缘线条与苹果肌复位感，高级灰背景柔光棚拍",
  },
  {
    id: "tpl-jawline-side",
    label: "45° 侧颜下颌线轮廓",
    category: "轮廓",
    aspectRatio: "3:4",
    prompt: "45度侧颜光影人像，清晰下颌折角与柔和下巴弧度，发丝分明，电影级自然人像色调",
  },
  {
    id: "tpl-forehead-full",
    label: "饱满额头柔和骨相",
    category: "额部",
    aspectRatio: "3:4",
    prompt: "露额清透发型正面人像，额部弧度圆润自然，T区柔和漫反射光泽，高级审美纪实质感",
  },
  {
    id: "tpl-brow-microblade",
    label: "野生绒毛眉形精修",
    category: "眉部",
    aspectRatio: "3:4",
    prompt: "高清半身人像，根根分明的自然野生眉毛流感，眉峰弧度贴合骨相，柔和日常通勤妆容",
  },
  {
    id: "tpl-neck-smooth",
    label: "天鹅颈细纹淡化肖像",
    category: "颈部",
    aspectRatio: "3:4",
    prompt: "低领素色针织上衣半身人像，修长匀称颈部线条，颈部肌肤细腻平整与面部肤色一致",
  },
  {
    id: "tpl-skin-glow",
    label: "水光清透素颜肌质感",
    category: "肤质",
    aspectRatio: "3:4",
    prompt: "清晨自然逆光特写，水润光泽感健康裸肌，细微绒毛与真实毛孔可见，清透呼吸感",
  },
  {
    id: "tpl-three-view-sheet",
    label: "标准正侧三视图棚拍",
    category: "三视图",
    aspectRatio: "16:9",
    prompt: "医美美学档案标准三视图构图（正面、45度侧面、90度侧面），统一纯色中性背景与均衡无影棚光",
  },
  {
    id: "tpl-preop-record",
    label: "术前咨询自然光档案",
    category: "档案",
    aspectRatio: "3:4",
    prompt: "真实纪实咨询室柔和漫射光，素颜自然直视镜头，表情放松端庄，还原真实面部光影结构",
  },
  {
    id: "tpl-postop-7d",
    label: "术后恢复期自然日常",
    category: "复诊",
    aspectRatio: "3:4",
    prompt: "明亮简约咖啡馆靠窗自然光，轻盈休闲穿搭，松弛微笑自拍视角，真实生活纪实质感",
  },
  {
    id: "tpl-postop-30d",
    label: "术后稳定态精致氛围",
    category: "复诊",
    aspectRatio: "3:4",
    prompt: "高级简约室内暖调自然光，自然清透淡妆，自信大方神态，杂志级商业美学人像质感",
  },
  {
    id: "tpl-ip-portrait",
    label: "医美美学 IP 形象大片",
    category: "IP",
    aspectRatio: "9:16",
    prompt: "竖版高清时尚人物大片，简约低饱和度建筑空间背景，精致剪裁套装，通透立体面部打光",
  },
  {
    id: "tpl-outdoor-daylight",
    label: "户外柔和日光漫步",
    category: "场景",
    aspectRatio: "9:16",
    prompt: "午后微风街景虚化背景，暖阳轻洒发丝与侧脸轮廓，自然胶片色调，松弛氛围感人像",
  },
  {
    id: "tpl-clinic-consult",
    label: "高端美学诊室实景",
    category: "场景",
    aspectRatio: "16:9",
    prompt: "现代极简奶油风美学空间，柔和隐藏灯带与落地窗光，端庄从容半身人像，细腻真实影调",
  },
] as const

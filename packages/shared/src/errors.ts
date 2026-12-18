import type { SessionInvalidReason, StepStatus, TaskStatus } from "./constants"

/**
 * 统一错误码。语义严格，不许混用：
 *   400 参数 / 401 未登录 / 403 无权限 / 404 不存在 / 409 冲突 / 422 业务规则 / 429 限流 / 402 余额不足
 */
export type ErrorCode =
  | "UNAUTHENTICATED"
  | "INVALID_CREDENTIALS"
  | "SESSION_EXPIRED"
  | "SESSION_SUPERSEDED"
  | "ACCOUNT_DISABLED"
  | "FORBIDDEN"
  | "TENANT_FORBIDDEN"
  | "NOT_FOUND"
  | "METHOD_NOT_ALLOWED"
  | "INVALID_PARAM"
  | "STEP_LOCKED"
  | "DUPLICATE_SUBMIT"
  | "STORE_ALREADY_PURCHASED"
  | "STORE_PRODUCT_EXISTS"
  | "STORE_TIER_UNAVAILABLE"
  | "ACCOUNT_EXISTS"
  | "WORKFLOW_EXISTS"
  | "TEMPLATE_EXISTS"
  | "PIN_LIMIT_EXCEEDED"
  | "INSUFFICIENT_POINTS"
  | "PAYMENT_UNAVAILABLE"
  | "CDKEY_USED"
  | "CDKEY_UNAVAILABLE"
  | "CDKEY_WORKFLOWS_ALREADY_GRANTED"
  | "INVITE_EXHAUSTED"
  | "INVITE_EXPIRED"
  | "SEAT_LIMIT_EXCEEDED"
  | "ALREADY_MEMBER"
  | "PAYOUT_INSUFFICIENT_SETTLED"
  | "PAYOUT_STATE_CONFLICT"
  | "NO_ACCESS_PERMISSION"
  | "RATE_LIMITED"
  | "UPSTREAM_ERROR"
  | "INTERNAL"

export const ERROR_STATUS: Record<ErrorCode, number> = {
  UNAUTHENTICATED: 401,
  INVALID_CREDENTIALS: 401,
  SESSION_EXPIRED: 401,
  SESSION_SUPERSEDED: 401,
  ACCOUNT_DISABLED: 403,
  FORBIDDEN: 403,
  TENANT_FORBIDDEN: 403,
  NOT_FOUND: 404,
  METHOD_NOT_ALLOWED: 405,
  INVALID_PARAM: 400,
  STEP_LOCKED: 409,
  DUPLICATE_SUBMIT: 409,
  STORE_ALREADY_PURCHASED: 409,
  STORE_PRODUCT_EXISTS: 409,
  STORE_TIER_UNAVAILABLE: 422,
  ACCOUNT_EXISTS: 409,
  WORKFLOW_EXISTS: 409,
  TEMPLATE_EXISTS: 409,
  PIN_LIMIT_EXCEEDED: 422,
  INSUFFICIENT_POINTS: 402,
  PAYMENT_UNAVAILABLE: 422,
  CDKEY_USED: 409,
  CDKEY_UNAVAILABLE: 422,
  CDKEY_WORKFLOWS_ALREADY_GRANTED: 409,
  INVITE_EXHAUSTED: 409,
  INVITE_EXPIRED: 422,
  SEAT_LIMIT_EXCEEDED: 422,
  ALREADY_MEMBER: 409,
  PAYOUT_INSUFFICIENT_SETTLED: 422,
  PAYOUT_STATE_CONFLICT: 409,
  NO_ACCESS_PERMISSION: 403,
  RATE_LIMITED: 429,
  UPSTREAM_ERROR: 502,
  INTERNAL: 500,
}

/** 用户可见文案。全部中文集中在此，禁止散落在组件里 */
export const ERROR_MESSAGE: Record<ErrorCode, string> = {
  UNAUTHENTICATED: "请先登录后再继续。",
  // ⚠️ 规格缺失（PRD / api-contracts 未给出账号或密码错误的文案），T02 暂定，待产品确认
  INVALID_CREDENTIALS: "账号或密码不正确。",
  SESSION_EXPIRED: "登录状态已过期，请重新登录。",
  SESSION_SUPERSEDED: "当前账号已在其他设备或浏览器登录，本设备已自动退出。",
  ACCOUNT_DISABLED: "当前账号已被停用，请联系管理员。",
  FORBIDDEN: "没有访问权限。",
  TENANT_FORBIDDEN: "该资源不属于当前机构。",
  NOT_FOUND: "没有找到对应内容。",
  METHOD_NOT_ALLOWED: "请求方法不支持。",
  INVALID_PARAM: "请求参数不正确。",
  STEP_LOCKED: "当前步骤还未解锁，请先完成上一步。",
  DUPLICATE_SUBMIT: "任务已提交，请勿重复点击。",
  STORE_ALREADY_PURCHASED: "已购买该商品，可在商城素材文件夹中查看。",
  STORE_PRODUCT_EXISTS: "该系统商品编号已存在。",
  STORE_TIER_UNAVAILABLE: "该商品版本暂不可购买。",
  ACCOUNT_EXISTS: "该手机号或邮箱已被注册，请直接登录。",
  WORKFLOW_EXISTS: "该工作流或步骤标识已存在。",
  TEMPLATE_EXISTS: "模板或候选提示词的 ID 已存在。",
  PIN_LIMIT_EXCEEDED: "最多可置顶 6 个常用工作流，请先取消一个。",
  INSUFFICIENT_POINTS: "积分不足，请先充值。",
  PAYMENT_UNAVAILABLE: "该支付方式暂不可用。",
  CDKEY_USED: "兑换码已使用",
  CDKEY_UNAVAILABLE: "兑换码已作废、过期或达到使用上限。",
  CDKEY_WORKFLOWS_ALREADY_GRANTED: "该兑换码包含的工作流均已解锁。",
  INVITE_EXHAUSTED: "邀请码已达到使用上限。",
  INVITE_EXPIRED: "邀请码已过期。",
  SEAT_LIMIT_EXCEEDED: "当前机构席位已满，请联系管理员扩容。",
  ALREADY_MEMBER: "该账号已是当前机构成员。",
  PAYOUT_INSUFFICIENT_SETTLED: "可提现已结算佣金不足（冻结期内佣金不可提现）。",
  PAYOUT_STATE_CONFLICT: "未审核通过的提现单不能直接打款。",
  NO_ACCESS_PERMISSION: "当前账号没有使用权限，请联系管理员。",
  RATE_LIMITED: "操作过于频繁，请稍后再试。",
  UPSTREAM_ERROR: "模型服务暂时不可用，请稍后重试。",
  INTERNAL: "服务暂时繁忙，请稍后重试。",
}

export const STORE_CATEGORY_LABEL = {
  nose: "鼻部",
  eyes: "眼部",
  lifting: "提升",
  neck: "颈部",
  chin: "下巴",
  forehead: "额头",
  brow: "眉毛",
  body: "身材",
} as const

export const RECHARGE_COPY = {
  title: "积分充值",
  yuan: "元",
  bonus: "含赠送",
  buy: "支付宝充值",
  creating: "正在创建订单",
  cashier: "打开支付宝收银台",
  copyLink: "复制支付链接",
  linkCopied: "支付链接已复制。",
  copyFallback: "请手动复制支付链接。",
  check: "查询到账",
  checking: "正在查询",
  pending: "待支付",
  paid: "已到账",
  closed: "已关闭",
  qrTitle: "支付宝动态付款码",
  recent: "最近充值订单",
  empty: "暂无充值订单。",
  providerError: "支付宝暂不可用，请稍后重试。",
  wechatBuy: "微信支付",
  wechatQrTitle: "微信支付二维码",
  wechatScan: "请使用微信扫一扫支付",
  wechatCheck: "我已支付",
  wechatUnavailable: "微信支付未开通，请使用支付宝。",
  wechatProviderError: "支付通道暂时不可用，请改用支付宝。",
  wechatNotifyRejected: "支付通知处理失败",
} as const

export const CDKEY_COPY = {
  redeemTitle: "兑换 CDKEY",
  manageTitle: "兑换码管理",
  code: "兑换码",
  redeem: "立即兑换",
  working: "处理中",
  pointsGranted: "已到账",
  workflowsGranted: "已解锁工作流",
  openWorkflows: "前往工作流",
  batch: "批次",
  create: "生成兑换码",
  issueCount: "生成数量",
  points: "积分",
  workflow: "工作流",
  kind: "权益类型",
  maxUses: "每码可用次数",
  expiry: "到期时间",
  revoke: "作废",
  revoked: "已作废",
  revokeConfirm: "作废后此码将无法继续兑换。确认作废？",
  exportCsv: "导出 CSV",
  usage: "使用次数",
  noCodes: "暂无兑换码。",
  unknownWorkflows: "所选工作流不存在或尚未发布。",
  locked: "待解锁",
} as const

export const MOBILE_COPY = {
  workbench: "工作台",
  assets: "资产",
  account: "我的",
  recharge: "充值",
  navigation: "移动工作台导航",
  restoring: "正在恢复工作流进度…",
  resume: "继续上次任务",
  restoreFailed: "暂时无法恢复工作流，请重试。",
  desktop: "打开桌面工作台",
  sharedAccountNotice: "电脑端和手机版共用同一个账号、积分余额和使用权限。",
  localProgressNotice: "手机版工作流进度会保存到本机，下次进入可继续。",
} as const

export const STORE_COPY = {
  refresh: "距离商城刷新",
  empty: "当前品类暂无上架商品。",
  base: "基础版",
  pro: "Pro 版",
  buy: "购买",
  buying: "正在购买",
  purchased: "已购买",
  viewAssets: "查看已购素材",
  unavailable: "暂未开放",
  deliveryUnavailable: "商品素材暂不可交付，请稍后再试。",
  offerChanged: "商品价格或上架状态已更新，请确认后再购买。",
  assetCount: (count: number) => `${count} 张`,
  purchaseSuccess: "购买成功，素材已存入商城素材文件夹。",
} as const

export const ADMIN_STORE_COPY = {
  title: "商城商品",
  create: "新建商品",
  edit: "编辑商品",
  save: "保存",
  close: "关闭",
  search: "搜索",
  searchCode: "搜索商品编号",
  allCategories: "全部品类",
  empty: "没有符合条件的商品。",
  loading: "正在加载商品…",
  saved: "已保存商品。",
  noChanges: "当前没有要保存的修改。",
  code: "商品编号",
  name: "商品名称",
  category: "品类",
  description: "商品描述",
  cover: "封面地址",
  baseCount: "基础版张数",
  proCount: "Pro 版张数",
  basePoints: "基础版价格（积分）",
  proPoints: "Pro 版价格（积分）",
  enabled: "上架",
  disabled: "下架",
  invalidCode: "商品编号需为一个大写字母和三位数字，例如 B001。",
  invalidCover: "封面地址需为站内绝对路径或 HTTPS 图片地址。",
  positiveBasePrice: "基础版价格必须为正整数。",
  price: (base: number, pro: number) => `基础版 ${base} 积分${pro > 0 ? ` · Pro 版 ${pro} 积分` : ""}`,
} as const

/** 会话失效提示文案（PRD §4.1 五态 + logged_out） */
export const SESSION_REASON_MESSAGE: Record<SessionInvalidReason, string> = {
  superseded: "当前账号已在其他设备或浏览器登录，本设备已自动退出。",
  expired: "登录状态已过期，请重新登录。",
  disabled: "当前账号已被停用，请联系管理员。",
  missing_cookie: "浏览器登录凭证已丢失，请重新登录。",
  invalid: "登录状态已失效，请重新登录。",
  logged_out: "已退出登录，请重新登录。",
}

/** 登录 / 注册表单与后台鉴权文案 */
export const AUTH_MESSAGE = {
  contactRequired: "请输入手机号或邮箱",
  contactInvalid: "请输入正确的手机号或邮箱。",
  passwordRequired: "请输入密码",
  passwordTooShort: "密码至少需要 6 位。",
  nicknameRequired: "请先填写昵称",
  captchaRequired: "请先输入右侧图形验证码。",
  captchaExpired: "图形验证码已过期，请刷新后重试。",
  captchaInvalid: "图形验证码不正确，请重新输入。",
  captchaLoadFailed: "验证码加载失败，请稍后重试。",
  agreementRequired: "请阅读并同意用户协议、隐私政策和 AI 内容规范",
  adminForbidden: "没有后台访问权限。",
  registerSuccess: "注册成功，已进入手机工作台。",
  registerRedirect: "注册成功，正在进入工作台。",
  registerFailed: "注册失败，请稍后重试。",
  loginFailed: "登录失败，请稍后重试。",
} as const

/** 认证页面 UI 文案集中表（避免组件内散落中文） */
export const AUTH_UI_COPY = {
  brand: "Vultimera",
  brandEn: "VULTIMERA",
  brandLower: "vultimera",
  brandTagline: "医美 AI 影像工作台",
  loginHeroTitleLine1: "让每一次改变，",
  loginHeroTitleLine2: "都清晰可见。",
  loginHeroSubtitleLine1: "从一张素人照出发，按品项多步生成高一致性术前术后与三视图影像，",
  loginHeroSubtitleLine2: "临床级肤色还原与多租户硬隔离，让机构视觉制作一站闭环。",
  loginEyebrow: "Vultimera",
  loginHeading: "登录工作台",
  loginWelcome: "欢迎回来",
  loginWorkspace: "登录 Vultimera 医美影像工作台",
  loginLanguage: "切换语言",
  simplifiedChinese: "简体中文",
  rememberAccount: "记住账号",
  registerNow: "立即注册",
  loginSubheading: "医美 AI 影像工作台",
  loginTabPassword: "密码登录",
  loginTabSms: "验证码登录",
  loginSubmit: "登录",
  loginSubmitting: "登录中...",
  noAccountPrefix: "还没有账号？",
  toRegisterButton: "注册新账户",
  forgotPasswordButton: "忘记密码？",
  recoveryHeading: "找回密码",
  recoverySubtitle: "验证注册手机号或邮箱，设置新密码",
  recoveryMethod: "验证方式",
  recoveryPhone: "手机验证",
  recoveryEmail: "邮箱验证",
  recoveryPhoneInput: "请输入注册手机号",
  recoveryEmailInput: "请输入注册邮箱",
  recoveryCode: "请输入 6 位验证码",
  recoverySend: "获取验证码",
  recoverySending: "发送中…",
  recoveryResend: "重新发送",
  recoveryWait: (seconds: number) => `${seconds} 秒后重发`,
  recoveryHint: "验证码 5 分钟内有效，请勿向他人透露。",
  recoverySent: "如该账号可找回，请查收验证码。5 分钟内有效，重发后旧码失效。",
  recoveryVerify: "验证身份",
  recoveryChecking: "验证中…",
  recoveryVerified: "验证通过，请在 5 分钟内设置新密码。",
  recoveryPassword: (min: number) => `新密码（至少 ${min} 位）`,
  recoveryConfirm: "再次输入新密码",
  recoverySubmit: "重置密码",
  recoverySaving: "重置中…",
  recoveryRestart: "重新验证",
  recoveryNewCode: "原验证码已使用，请重新获取验证码。",
  recoveryDone: "密码已重置",
  recoverySuccess: "原有登录已失效，请使用新密码重新登录。",
  recoveryMailSubject: "Vultimera 找回密码验证码",
  loginCodePlaceholder: "请输入 6 位验证码",
  loginCodeSent: "如该账号可登录，请查收验证码。5 分钟内有效。",
  loginMailSubject: "Vultimera 登录验证码",

  registerHeroTitleLine1: "开启临床级美学",
  registerHeroTitleLine2: "影像工作台",
  registerHeroSubtitleLine1: "注册后即可启用 16 套医美模板与 15 条自动化工作流，",
  registerHeroSubtitleLine2: "自动沉淀多租户资产并写入合规 AIGC 隐式标识。",
  registerEyebrow: "Vultimera",
  registerHeading: "创建工作台账号",
  registerWelcome: "欢迎加入",
  registerWorkspace: "注册 Vultimera 医美影像工作台",
  registerPassword: (min: number) => `密码（至少 ${min} 位）`,
  existingAccountPrefix: "已有账号？",
  registerSubheading: "医美 AI 影像工作台",
  registerSubmit: "创建账号",
  registerCodeRequired: "请先获取注册验证码。",
  registerCodeSent: "如该账号可注册，请查收验证码，5 分钟内有效。已有账号可直接登录。",
  registerMailSubject: "Vultimera 注册验证码",
  registerSubmitting: "创建中...",
  toLoginButton: "返回登录",

  showcaseCard1Title: "面诊实拍 · 术前评估",
  showcaseCard1Tag: "3:4 · 2K",
  showcaseCard2Title: "三视图 · 侧颜锁定",
  showcaseCard2Tag: "16:9 · 2K",
  showcaseMetric1Value: "15 条产线",
  showcaseMetric1Label: "73 步 DAG 依赖",
  showcaseMetric2Value: "AIGC XMP",
  showcaseMetric2Label: "无损隐式合规标",
  showcaseMetric3Value: "PG RLS",
  showcaseMetric3Label: "多租户硬隔离",
  showcaseLiveBadge: "多模型路由 · 异步 7 态显影",

  contactLabel: "手机号或邮箱",
  contactPlaceholder: "请输入手机号 / 邮箱",
  nicknameLabel: "昵称",
  nicknamePlaceholder: "请输入昵称",
  passwordLabel: "密码",
  passwordPlaceholder: "请输入密码",
  showPasswordLabel: "显示密码",
  hidePasswordLabel: "隐藏密码",
  captchaLabel: "图形验证码",
  captchaPlaceholder: "请输入验证码",
  captchaRefreshLabel: "刷新验证码",
  captchaAlt: "图形验证码",
  captchaLoading: "加载中...",
  humanVerifyBrand: "Vultimera",
  humanVerifyRequired: "请先完成人机验证。",
  humanVerifyExpired: "人机验证已失效，请重新验证。",
  humanVerifyIdle: "点击验证您是真人",
  humanVerifyChecking: "正在验证...",
  humanVerifySuccess: "验证成功",
  humanVerifyFailed: "验证失败，点击重试",
  heroSlogan: "让每一次改变，都清晰可见。",
  heroSloganEn: "EVERY CHANGE, CLEARLY SEEN.",
  pauseLoginMotion: "暂停动效",
  playLoginMotion: "播放动效",

  agreementPrefix: "我已阅读并同意",
  agreementTerms: "用户协议",
  agreementSeparator: "、",
  agreementPrivacy: "隐私政策",
  agreementAnd: "和",
  agreementAiGuidelines: "AI 内容规范",
  agreementSuffix: "，知悉人像等敏感信息会按生成目的处理。",

  footerNotice: "Vultimera 医美 AI 影像工作台，积分仅用于站内消费。",
  footerAbout: "服务介绍",
  footerPricing: "价格说明",
  footerTerms: "用户协议",
  footerPrivacy: "隐私政策",
  footerAiGuidelines: "AI 内容规范",
  footerContact: "联系我们",

  adminHeroLine1: "把灵感、画面、",
  adminHeroLine2: "资产与流程",
  adminHeroLine3: "收进同一个工作台。",
  adminHeroDesc: "使用管理员账号进入后台，管理客户、使用权限、定价和业务数据。",
  adminCard1Eyebrow: "用户管理",
  adminCard1Title: "账号状态可控",
  adminCard1Desc: "查看注册用户、禁用账号，并统一维护联系方式与积分余额。",
  adminCard2Eyebrow: "积分设置",
  adminCard2Title: "图片价格可调",
  adminCard2Desc: "后台可以按模型线路设置消耗积分，前台会按最新配置自动扣减。",
  adminCard3Eyebrow: "客户列表",
  adminCard3Title: "权限与状态可追踪",
  adminCard3Desc: "通过分页列表查询客户，并维护账号状态和使用权限。",
  adminEyebrow: "管理后台",
  adminHeading: "登录管理后台",
  adminNormalLogin: "普通登录",
  adminContactLabel: "邮箱或手机号",
  adminContactPlaceholder: "例如：name@example.com / 13800000000",
  adminPasswordPlaceholder: "至少 6 位",
  adminCaptchaPlaceholder: "输入右侧验证码",
  adminSubmit: "登录后台",
} as const

export const RECOVERY_MESSAGE = {
  invalidContact: "请输入注册时使用的中国大陆手机号或邮箱。",
  invalidCode: "验证码错误或已失效，请检查后重试或重新获取。",
  codeRequired: "请输入收到的 6 位验证码。",
  expired: "本次验证已失效，请重新验证。",
  unavailable: "当前验证服务未开通或暂不可用，请稍后重试或联系管理员。",
  failed: "操作未完成，请稍后重试。",
  mismatch: "两次输入的密码不一致。",
  samePassword: "新密码不能与原密码相同。",
  tooLong: "新密码最多 128 位。",
} as const

/** 公开协议审阅稿。正式条款、运营主体及生效信息需由运营方确认。 */
export const POLICY_COPY = {
  navigation: "协议与规范",
  contents: "目录",
  top: "回到顶部",
  login: "返回登录",
  draft: "审阅稿 · 未生效",
  reference: "相关法规",
  terms: {
    title: AUTH_UI_COPY.agreementTerms,
    intro: "欢迎使用 Vultimera 医美影像工作台。请在注册、上传人像或使用积分前，了解服务范围和使用约定。",
    sections: [
      {
        title: "服务与使用范围",
        text: "你可以上传参考图、编写提示词，使用 AI 生成人像素材，并在资产库中查看和管理作品。生成图用于创意设计和视觉沟通，不能作为诊断依据、治疗建议或真实疗效的证明。",
      },
      {
        title: "账号与安全",
        text: "请使用本人可正常接收信息的手机号或邮箱注册，妥善保管密码。代表机构使用时，请先确认你有相应权限。请勿共享账号、绕过人机验证或访问他人的素材。发现异常登录或扣费时，请停止相关操作，保留时间和任务编号，联系所属机构的管理员协助核查。",
      },
      {
        title: "素材授权与作品使用",
        text: "提交前，请确认你有权使用参考图、文字和其中的人物肖像，授权范围应覆盖拟进行的 AI 处理。获准制作样稿不代表获准公开发布。使用生成结果前，请另行核实肖像、著作权、商标及商业用途许可。相似输入可能得到相近结果，平台不保证结果具有独占性。",
      },
      {
        title: "积分与任务结算",
        text: "提交生成任务前，请核对所选模型、数量和页面显示的积分。系统会先冻结相应积分，任务成功后扣除，失败或超时后释放对应的冻结积分。购买商城素材或解锁工作流时，请单独查看该项的价格和使用范围。遇到结算差异，请保留订单号和任务记录。",
      },
      {
        title: "AI 标识与对外发布",
        text: "资产库下载的生成图可在文件元数据中包含 AI 生成标识和内容编号，部分图片还带有可见水印。即使下载的原图没有可见水印，发布时仍须主动声明，使用发布平台的标识功能，并在画面或相邻说明中清楚标注“AI 生成”。请勿恶意移除、篡改或隐藏标识。",
      },
      {
        title: "服务中断与停止使用",
        text: "网络或模型服务异常可能导致任务延迟或失败。请先查看任务状态，避免重复提交。资产库有容量限制，请及时备份有权留存的作品。停止使用时，请退出登录，妥善处理本地副本，并按授权约定删除到期素材。",
      },
      {
        title: "协议更新与争议处理",
        text: "如对素材授权、服务或费用有异议，请保留必要记录，先与服务运营方沟通。协商未果时，可依法通过投诉或诉讼等方式处理。本稿尚未生效，正式版本需列明签约主体、联系渠道、生效日期及重大变更的通知方式。",
      },
    ],
    reference: "生成式人工智能服务管理暂行办法",
  },
  privacy: {
    title: AUTH_UI_COPY.agreementPrivacy,
    intro: "这份政策说明 Vultimera 如何处理账号信息、人像素材和创作记录，以及你可以如何管理这些信息。",
    sections: [
      {
        title: "账号、登录与安全验证",
        text: "注册时需要昵称、手机号或邮箱及密码。系统保存密码的哈希值，使用会话 Cookie 维持登录状态，并结合终端类型、IP 地址、账号和人机验证结果限制异常请求。勾选“记住账号”后，当前浏览器会保存登录账号，请勿在共用设备上勾选。注册、验证码登录或找回密码时，如果选择短信验证，系统会将手机号和验证码发送给当前启用的阿里云号码认证服务或腾讯云短信服务。如果选择邮箱验证，系统会将邮箱地址和验证码发送给腾讯云邮件推送服务。找回密码验证通过后，浏览器会短时保存一次性重置凭证。",
      },
      {
        title: "人像与敏感个人信息",
        text: "生成相似人像需要模型分析参考图中的面部特征。可识别的人像可能涉及生物识别、医疗健康等敏感个人信息，泄露或误用可能导致身份冒用或隐私暴露。请在处理前取得所需的单独同意。若不同意，请勿提交相关人像，依赖这些信息的生成任务将无法完成。登录页的扫描动画不会开启摄像头或采集你的面部信息。",
      },
      {
        title: "上传、生成与订单记录",
        text: "上传时，系统接收原文件及文件名、格式、大小和文件摘要。为执行任务、展示结果和核对积分，系统记录参考图地址、提示词、模型与参数、任务状态、生成结果及来源。使用充值服务时，系统还会处理订单号、金额及支付状态。请勿在文件名或提示词中写入病历号、证件号等无关信息。",
      },
      {
        title: "参与处理的服务商",
        text: "根据部署配置，文件可保存在本地或对象存储中。生成时，启用的模型服务商可能接收提示词、参考图及任务参数。重试时可能切换服务商。充值时，所选支付机构参与处理订单。具体服务商、数据存放地区、是否跨境及是否用于模型训练，仍需运营方逐项说明，请在确认前避免上传敏感素材。",
      },
      {
        title: "保存期限与删除",
        text: "工作台会话最长为 30 天。每个账号的生成图记录默认保留最近 200 张，实际容量以资产库提示为准。你可以在资产库中删除不再需要的素材。清理记录并不意味着所有文件、备份及服务商副本已同步删除。上传文件、日志、备份及外部副本的保存和清理期限仍待确认。",
      },
      {
        title: "未成年人信息",
        text: "请尽量避免使用未成年人的照片。涉及不满十四周岁未成年人的个人信息时，需要取得其父母或其他监护人的同意。无法核实年龄、监护关系或授权用途时，请勿上传或发布。",
      },
      {
        title: "你的权利与联系方式",
        text: "你可以依法请求查阅、复制、更正或删除个人信息，也可以撤回基于同意作出的授权。机构用户可先请所属机构管理员协助定位相关账号和任务。提出请求时请仅提供必要信息，不要发送密码或完整病历。个人信息处理者名称、隐私联系方式、注销及投诉受理流程仍待运营方确认。",
      },
    ],
    reference: "中华人民共和国个人信息保护法",
  },
  "ai-guidelines": {
    title: AUTH_UI_COPY.agreementAiGuidelines,
    intro: "从选择参考图到公开发布，请保护画中人的权益，让每一位看到作品的人都能分辨真实影像与 AI 创作。",
    sections: [
      {
        title: "先确认肖像和素材授权",
        text: "上传顾客或模特的照片前，请确认本人已了解生成目的、处理方式和展示范围，并取得所需授权。公开可见的照片也可能受权利保护。授权仅限内部沟通的作品，请勿用于门店宣传、社交媒体或广告投放。",
      },
      {
        title: "区分模拟效果与真实案例",
        text: "可以用生成图讨论构图、光线、妆容和视觉风格。请勿把模拟图包装成真实术前术后对比、复诊记录或顾客见证，也不要用它承诺治疗效果。即使标有“AI 生成”，也不能用误导性的标题或排版暗示真实疗效。",
      },
      {
        title: "保护身份与隐私",
        text: "请先裁去无关人脸，遮挡姓名、联系方式、病历和定位信息。不得冒用他人身份，伪造医生、患者或公众人物的推荐，或通过换脸制作欺骗、侮辱、骚扰他人的内容。不得利用未成年人的形象制作性化或剥削性内容。",
      },
      {
        title: "避免有害和侵权内容",
        text: "不得制作或传播诈骗、色情、暴力恐吓、仇恨歧视等违法有害内容。不得擅用他人的作品、商标或机构标识制造虚假合作关系。请勿通过拆分提示词、替换字符或反复变换图片等方式规避内容审核。",
      },
      {
        title: "发布时保留 AI 标识",
        text: "请保留原文件中的来源信息和生成标识。对外发布时，请主动声明并使用发布平台的 AI 标识功能。在图片显著位置或紧邻图片的说明中，可写明“AI 生成示意图，仅供视觉沟通”。裁切、拼接或转码后，请再次检查标识是否清晰可见。",
      },
      {
        title: "人工复核与问题处理",
        text: "发布前，请逐一核对人像、解剖细节、图中文字及授权范围。发现错误、冒用或授权争议时，先暂停传播，下架自己可控制的相关内容，保存任务编号、链接和必要截图。通过发布平台的举报渠道或所属机构管理员反馈，避免再次传播涉及隐私的原图。",
      },
    ],
    reference: "人工智能生成合成内容标识办法",
  },
} as const

/** 生成工作台校验与错误文案 */
export const GENERATE_MESSAGE = {
  promptRequired: "请输入提示词后再开始生成。",
  promptTooLong: "提示词最多 2000 个字符。",
  complianceRequired: "请先完成生成前合规确认。",
  contentBlocked: "提示词包含不符合内容安全规范的词汇，请修改后重试。",
  invalidModelOrRoute: "所选模型或线路不可用，请刷新页面后重试。",
  refLimitExceeded: "参考图数量超出当前线路上限。",
  invalidRefUrl: "请输入有效的参考图链接（需以 http:// 或 https:// 开头）。",
  taskNotFound: "生成任务不存在或已被清理。",
  submitFailed: "生成任务提交失败，请稍后重试。",
  logoutFailed: "退出失败，请稍后重试。",
} as const

/** 生成模板相关文案（T29b）。函数形式用于带出具体数值 */
export const TEMPLATE_MESSAGE = {
  notFound: "所选模板不存在或已下架，请刷新页面后重试。",
  idRequired: "模板 ID 不能为空。",
  idTooLong: "模板 ID 最多 64 个字符。",
  candidateIdTooLong: "候选提示词 ID 最多 64 个字符。",
  tooManyCandidates: "最多选择 6 条候选提示词。",
  candidatesRequireTemplate: "请先选择模板，再选择候选提示词。",
  modelLocked: (model: string) => `当前模板已锁定「${model}」，请勿改选其他模型。`,
  aspectRatioLocked: (ratio: string) => `当前模板已锁定 ${ratio} 比例，请勿修改。`,
  imageSizeLocked: (size: string) => `当前模板已锁定 ${size} 尺寸，请勿修改。`,
  requiredReferences: (n: number) => `当前模板至少需要 ${n} 张参考图。`,
  tooManyReferences: (n: number) => `当前模板最多支持 ${n} 张参考图。`,
  duplicateCandidate: "候选提示词选择重复，请重新选择。",
  unknownCandidate: "所选候选提示词不存在，请刷新页面后重试。",
  userPromptNotAllowed: "当前模板不接受自定义提示词。",
  emptyPrompt: "请输入提示词后再开始生成。",
} as const

export const ADMIN_TEMPLATE_COPY = {
  title: "生成模板",
  create: "新建模板",
  edit: "编辑模板",
  save: "保存",
  close: "关闭",
  delete: "删除模板",
  deleteConfirm: "确定删除模板及其所有候选提示词？",
  clearConfirm: "确定清空这段提示词？",
  clear: "清空正文",
  empty: "暂无模板。",
  id: "模板 ID",
  name: "名称",
  summary: "简介",
  enabled: "上架",
  disabled: "下架",
  order: "排序权重",
  mainPrompt: "主提示词",
  candidatePrompt: "候选正文",
  candidates: "候选提示词",
  addCandidate: "添加候选",
  candidateLabel: "候选标题",
  removeCandidate: "移除候选",
  moveUp: "上移",
  moveDown: "下移",
  model: "推荐模型",
  ratio: "推荐比例",
  size: "推荐尺寸",
  slots: "参考图槽位",
  requiredRefs: "必填参考图",
  requireRef: "必须使用参考图",
  lockModel: "锁定模型",
  lockRatio: "锁定比例",
  lockSize: "锁定尺寸",
  allowUserPrompt: "允许自定义提示词",
  hideSystemPrompt: "生成时隐藏主提示词",
  placeholder: "提示词输入框占位文本",
  cover: "封面地址",
  loading: "加载中…",
  saved: "已保存模板。",
  deleted: "已删除模板。",
  noChanges: "当前没有要保存的修改。",
  previousPage: "上一页",
  nextPage: "下一页",
  progress: (page: number, total: number) => `第 ${page} 页，共 ${total} 套模板`,
  mainPromptLength: (count: number) => `主提示词 ${count} 字`,
  blankPreserves: "已有正文留空时保留，点击「清空正文」可明确删除。",
  markedForClear: "保存后将清空正文。",
  invalidId: "模板 ID 需为 3–40 位小写字母、数字或连字符。",
  invalidReferences: "必填参考图数量不能超过参考图槽位。",
  missingModel: "锁定模型前，请先填写推荐模型。",
  missingCandidatePrompt: "新增候选必须填写提示词正文。",
  missingCandidateLabel: "请输入候选标题。",
} as const

/** 生成任务 7 态 + 终态中文文案表（PRD §4.2 原文对齐） */
export const TASK_STATUS_META: Record<
  TaskStatus,
  { label: string; hint: string; failurePrefix?: string }
> = {
  queued: {
    label: "排队中",
    hint: "当前步骤任务已提交，正在等待生成通道。",
    failurePrefix: "排队阶段失败",
  },
  preparing: {
    label: "正在准备参考图",
    hint: "正在整理本步骤素材和上一步确认图，必要时会压缩参考图。",
    failurePrefix: "参考图准备失败",
  },
  submitting: {
    label: "正在提交模型",
    hint: "正在把当前步骤提交给模型服务，请不要重复点击。",
    failurePrefix: "模型提交失败",
  },
  running: {
    label: "生成中",
    hint: "模型正在生成当前步骤图片，完成后会自动同步到当前步骤和资产库。",
    failurePrefix: "模型生成失败",
  },
  saving: {
    label: "正在保存资产",
    hint: "模型已返回结果，正在保存当前步骤资产；预览会先显示，原图后台继续同步。",
    failurePrefix: "结果保存失败",
  },
  downloadingResult: {
    label: "正在下载结果",
    hint: "模型已返回图片地址，正在拉取临时结果；拿到后会先显示预览图。",
    failurePrefix: "结果下载失败",
  },
  finished: {
    label: "已完成",
    hint: "图片已生成并自动同步至资产库。",
  },
  failed: {
    label: "生成失败",
    hint: "当前步骤生成失败，未成功生成不会扣除积分。",
  },
  timeout: {
    label: "超时解卡",
    hint: "上次生成任务已超时，已自动解除卡住状态。已生成的图片仍会保留在工作流文件夹和资产库。",
  },
}

/** 生成前合规确认 4 项条款（PRD §4.2） */
export const COMPLIANCE_ITEMS = [
  "我对提示词、参考图及其中人物拥有合法权利或充分授权，不冒用他人身份。",
  "我单独同意平台及必要的模型服务商为本次创作处理人脸、肖像等敏感个人信息。",
  "我不会把结果当作真实医疗效果、诊断结论或用于虚假、误导性宣传。",
  "我申请下载不含可见水印的原图；对外传播时会主动标注 AI 生成，不伪造或隐匿其来源。",
] as const

/** 生成工作台与工作区顶部导航 UI 文案 */
export const GENERATE_UI_COPY = {
  navGenerate: "自由生成",
  navFactory: "品项工作流",
  navAssets: "资产审片库",
  navStore: "灵感商城",
  navMenuToggle: "切换导航菜单",
  logoutButton: "退出登录",
  pointsUnit: "积分",
  pointsPerImageUnit: "积分/张",
  balanceLabel: "可用积分",

  studioTitle: "Vultimera · 人像生成工作台",
  studioSubtitle: "16 套临床级医美预设模板与多模型容灾路由，提交后进入异步队列并实时同步 7 态光学显影进度。",
  studioReadyBadge: "多模型路由就绪",
  studioComplianceBadge: "隐式 AIGC 合规标",

  sectionModel: "模型与线路",
  sectionRoute: "执行线路",
  sectionRatio: "画幅比例",
  sectionSize: "输出尺寸",
  sectionCount: "生成张数",
  sectionRefs: "参考图链接",
  sectionTemplate: "场景模板",
  sectionPrompt: "画面提示词",
  sectionCompliance: "生成前合规确认",

  maxRefPrefix: "最多支持",
  maxRefSuffix: "张参考图",
  refUrlPlaceholder: "粘贴参考图 URL（https://...）",
  addRefButton: "添加",
  removeRefButton: "移除",
  templateEmptyHint: "暂无可用模板，可直接输入提示词生成。",
  templateFreeOption: "自由生成",
  templateFreeSummary: "不锁定模型与画幅，自由描述人像细节与参数。",
  templateLockedBadge: "模板锁定参数",
  templateCustomBadge: "自由参数",
  templateCandidates: "候选提示词",
  templateModelUnavailable: "当前模板锁定的模型暂无可用线路。",
  opticalRenderingLabel: "光学显影渲染中…",
  promptPlaceholder: "描述人物特征、光线、机位、场景与质感要求，例如：自然柔和棚拍光，高清写实人像质感...",

  complianceReady: "生成授权已确认（本次浏览器会话有效）",
  compliancePending: "生成前请完成 4 项必要确认",
  complianceCheckAll: "我已逐条阅读并全部确认以上 4 项合规要求",
  complianceExpand: "展开条款",
  complianceCollapse: "收起条款",

  estimatedCostPrefix: "本次预计消耗",
  submitIdle: "开始生成",
  submitBusy: "提交任务中...",

  resultsHeading: "生成队列与结果画布",
  resultsCountUnit: "个任务",
  emptyResultsTitle: "尚未提交生成任务",
  emptyResultsDesc: "在左侧配置好模型、比例、尺寸与提示词后点击「开始生成」，系统将以 7 态实时推进并自动沉淀结果。",
  taskIdPrefix: "任务",
  reservedPrefix: "预扣",
  chargedPrefix: "实扣",
  openOriginal: "查看原图",
  refundedBadge: "失败已退回积分",
  imageUnit: "张",
  countUnit: "张",
  loadingWorkspace: "正在初始化工作台配置...",
  uploadRefTitle: "上传素人参考图",
  uploadRefHint: "拖拽图片到此处或点击选择，支持 JPG / PNG / WebP",
  uploadRefBusy: "上传中...",
  uploadRefFailed: "参考图上传失败，请检查文件格式与大小后重试。",
  pasteUrlToggle: "使用链接添加",
  advancedParamsLabel: "高级参数",
  advancedParamsExpand: "展开",
  advancedParamsCollapse: "收起",
  canvasSingleView: "单图预览",
  canvasCompareView: "术前术后对比",
  canvasBeforeLabel: "参考原图",
  canvasAfterLabel: "生成效果",
  canvasDownload: "下载原图",
  canvasCompareNeedRef: "上传参考图后可开启术前术后滑动对比",
  filmstripHeading: "近期生成",
  allTemplatesOption: "全部模板",
} as const

/** 工作流模型与后台 CRUD 校验文案（T08） */
export const WORKFLOW_MESSAGE = {
  invalidWorkflowId: "工作流标识格式不正确（仅允许小写字母、数字、连字符和下划线）。",
  titleRequired: "请填写工作流名称。",
  invalidStatus: "工作流状态不正确。",
  invalidSortWeight: "排序权重必须为整数。",
  invalidUnlockPrice: "解锁积分必须为非负整数。",
  stepsRequired: "至少需要配置 1 个工作流步骤。",
  invalidStepId: "步骤标识格式不正确。",
  duplicateStepId: "同一工作流内的步骤标识不能重复。",
  duplicateStepSeq: "同一工作流内的步骤序号不能重复。",
  stepTitleRequired: "请填写步骤标题。",
  invalidStepKind: "步骤类型必须为 generate 或 manual。",
  invalidStepModel: "步骤模型与线路配置不能为空。",
  invalidStepAspectRatio: "步骤画幅比例不受支持。",
  invalidStepImageSize: "步骤输出尺寸不受支持。",
  invalidStepGenerateCount: "步骤生成张数须在 1 到 4 张之间。",
  invalidDependency: "步骤依赖引用了不存在的步骤或自身。",
  cyclicDependency: "工作流步骤存在循环依赖，无法保存。",
  invalidInputSlots: "步骤输入槽配置格式不正确。",
  invalidHiddenRefUrl: "内置参考图链接格式不正确。",
  workflowNotFound: "工作流不存在。",
  stepIdConflict: "步骤标识已被其他工作流占用。",
} as const

/** 工作流执行引擎校验与状态文案（T09，对齐 PRD §4.3 / §6.2） */
export const WORKFLOW_RUN_MESSAGE = {
  runNotFound: "工作流运行记录不存在。",
  stepNotFound: "工作流步骤不存在。",
  invalidRunId: "工作流运行编号格式不正确。",
  manualStepUseUpload: "当前步骤不是生成步骤，请在电脑端完成拼图或手动处理后继续。",
  stepNotAwaitingConfirm: "当前步骤尚未生成可供确认的结果。",
  assetNotInStep: "所选图片不属于当前步骤的生成结果。",
  workflowNotComplete: "请先确认所有步骤的结果，再完成工作流归档。",
  invalidRunTitle: "请填写有效的任务文件夹名称（1–60 字）。",
  pinInvalidWorkflow: "置顶列表中包含不存在或未发布的工作流。",
  stepSubmitFailed: "步骤任务提交失败，请稍后重试。",
  stepConfirmFailed: "确认结果失败，请稍后重试。",
  runStartFailed: "启动工作流失败，请稍后重试。",
  runCompleteFailed: "归档工作流失败，请稍后重试。",
  pinUpdateFailed: "更新置顶工作流失败，请稍后重试。",
} as const

/** 步骤五态文案表（PRD §4.3 原文对齐） */
export const STEP_STATUS_META: Record<StepStatus, { label: string; hint: string }> = {
  locked: {
    label: "已锁定",
    hint: "当前步骤还未解锁。你可以先查看步骤说明，完成上一个步骤后才能上传、确认或运行。",
  },
  ready: {
    label: "可运行",
    hint: "按右侧对话提示上传素材并确认后，即可运行。每一步完成后都会暂停，等你确认再进入下一步。",
  },
  running: {
    label: "生成中",
    hint: "无需停留在此页面。你可以先返回浏览其他工作流，任务会在后台继续；稍后重新进入时会自动恢复进度和结果。",
  },
  awaiting_confirm: {
    label: "待确认",
    hint: "当前步骤已生成候选图，请点选满意的结果后点击「确认并进入下一步」。",
  },
  confirmed: {
    label: "已完成",
    hint: "当前步骤结果已确认，后续依赖步骤已自动解锁。",
  },
}

/** /factory 自动化工作流工作台 UI 文案集中表（铁律 ⑦） */
export const FACTORY_UI_COPY = {
  pageTitle: "Vultimera · 医美品项工作流工厂",
  pageSubtitle:
    "15 条标准化多步 DAG 产线：上一步确认即自动锁定并传入下一步参考槽，确保整套术前术后与三视图五官一致。",
  searchPlaceholder: "搜索品项工作流，例如：眼、鼻、提升、展示面",
  categoryAll: "全部",
  categoryPinned: "已置顶",
  categoryEye: "眼部",
  categoryNose: "鼻部",
  categoryLift: "抗衰提升",
  categoryShowcase: "面诊与展示",
  pinnedHeading: "置顶常用工作流",
  pinnedLimitHint: "最多可置顶 6 个",
  allHeading: "全部品项流水线",
  emptySearchTitle: "未找到匹配的工作流",
  emptySearchDesc: "请尝试更换关键词，或清空搜索查看全部 15 条医美品项工作流。",
  clearSearch: "清空搜索",
  badgeAvailable: "可用",
  badgeComingSoon: "待开放",
  badgeUnlocked: "已解锁",
  pinAction: "置顶",
  unpinAction: "取消置顶",
  startAction: "立即创作",
  startingAction: "正在启动...",
  stepUnit: "步",
  slotUnit: "个输入槽",
  unlockPricePrefix: "解锁",
  freeBadge: "已包含",

  backToCatalog: "返回工作流目录",
  restartRun: "开启新任务",
  timelineHeading: "流水线步骤",
  dependsOnPrefix: "前置依赖",
  noDependsLabel: "首步可直接运行",
  serverPromptProtected: "服务端提示词加密注入（前端不可见）",
  visiblePromptLabel: "步骤说明与指引",
  inputSlotsHeading: "本步输入槽",
  autoLockedNotice: "已自动锁定上一步结果。",
  slotRequiredBadge: "必填",
  slotOptionalBadge: "可选",
  userRefsHeading: "补充参考图链接",
  extraPromptLabel: "补充要求（可选，拼在服务端主指令最末）",
  extraPromptPlaceholder: "可补充本次生成的细节、场景或效果要求（可选）",
  aspectRatioLabel: "输出画幅",
  runStepButton: "开始生成本步",
  runningStepButton: "步骤生成中...",
  reRunStepButton: "重新生成本步",
  prevStepButton: "上一步",
  confirmStepButton: "确认并进入下一步",
  confirmingButton: "确认中...",
  resultsHeading: "本步候选结果（点选确认）",
  noResultsYet: "提交后将在此展示候选结果，选定一张确认后即可自动解锁下一步。",
  selectedBadge: "已选中",
  confirmedBadge: "已锁定为本步结果",
  completeBanner: "全部步骤已完成，请为本次任务文件夹命名并保存到资产库。",
  completeTitlePlaceholder: "例如：鼻部修复案例-01",
  completeButton: "完成工作流",
  completingButton: "归档中...",
  completedNotice: "本次工作流已完成并归档至资产库文件夹：",
  lockedOverlayTitle: "当前步骤尚未解锁",
  manualStepNotice: "当前步骤不是生成步骤，请在电脑端完成拼图或手动处理后继续。",
  lastErrorPrefix: "上次运行未成功（已自动退回积分）：",
} as const

/** 素材上传与手工步骤覆盖文案（T10，对齐 PRD §4.3 / §6.3 / §9） */
export const UPLOAD_MESSAGE = {
  fileRequired: "请先选择要上传的图片文件。",
  fileTooLarge: "素材上传失败：单张图片不能超过 15M，请压缩后重新上传。",
  invalidImageType: "仅支持上传 PNG、JPG 或 WebP 格式的图片。",
  noUploadPermission: "请先开通使用权限后再上传参考图。",
  uploadFailed: "素材上传失败，请稍后重试。",
  assetNotFound: "资产不存在。",
  sourceRequired: "请上传图片、输入图片链接或从资产库选择素材。",
  manualOverrideSuccess: "已上传手动优化结果，当前步骤已解锁，可以进入下一步。",
  assetLibraryPicked: "已从你的资产库选取素材，请确认后继续。",
  manualSubmitFailed: "提交手工结果失败，请稍后重试。",
} as const

/** 手工步骤与手动覆盖组件 UI 文案（铁律 ⑦） */
export const MANUAL_STEP_COPY = {
  manualBadge: "手工处理步骤（不消耗积分）",
  overrideHeading: "手动上传覆盖本步结果",
  overrideToggleShow: "手动上传覆盖",
  overrideToggleHide: "收起手动覆盖",
  overrideSubtitle: "无需调用模型，上传手动修图/拼图或从资产库选图后本步立即解锁下一步。",
  tabUpload: "上传本地图片",
  tabLibrary: "从资产库选取",
  tabUrl: "粘贴图片链接",
  uploadHint: "支持 PNG / JPG / WebP，单张不超过 15MB。",
  uploadButton: "选择并上传图片",
  uploadingButton: "上传并应用中...",
  urlPlaceholder: "输入手动处理后的图片 URL（https://...）",
  urlSubmitButton: "确认覆盖并解锁下一步",
  submittingButton: "提交中...",
  libraryLoading: "正在加载你的资产库...",
  libraryEmpty: "资产库暂无可选图片，请先上传或生成素材。",
  libraryRefresh: "刷新资产库",
  libraryUseButton: "使用此资产解锁下一步",
  nextStepAction: "进入下一步",
} as const

/** 资产库接口提示与下载合规文案（T11，对齐 PRD §4.4） */
export const ASSET_MESSAGE = {
  invalidPatch: "请提供要更新的收藏状态或目标文件夹。",
  invalidCategory: "素材分类不正确（仅支持形象、服装或场景）。",
  downloadConsentRequired:
    "我申请下载不含可见水印的原图；对外传播时会主动标注 AI 生成，不伪造或隐匿其来源。",
  capacityNoticePrefix: "每个账号最多保留最近 ",
  capacityNoticeSuffix: " 张生成图片；超过后系统会自动清理最早的图片，请及时下载重要结果。",
  favoriteFailed: "更新收藏状态失败，请稍后重试。",
  deleteFailed: "删除资产失败，请稍后重试。",
  downloadFailed: "下载原图失败，请稍后重试。",
  zipEmptySelection: "请先勾选需要打包下载的资产。",
  zipBuildFailed: "打包下载失败，请稍后重试。",
} as const

/** /assets 资产库页面 UI 文案集中表（铁律 ⑦） */
export const ASSETS_UI_COPY = {
  pageTitle: "数字人像资产库",
  pageSubtitle: "按工作流文件夹、商城素材与个人素材分类沉淀作品，支持收藏、原图下载与一键打包。",
  tabAll: "全部资产",
  tabWorkflows: "工作流文件夹",
  tabStore: "商城素材",
  tabPersonal: "个人素材",
  allSubfolders: "全部子目录",
  favoritesOnly: "只看收藏中",
  selectAll: "全选当前",
  clearSelection: "取消全选",
  zipDownloadButton: "打包下载 ZIP",
  zipDownloading: "正在打包 ZIP...",
  selectedCountPrefix: "已选",
  itemUnit: "张",
  usagePrefix: "生成图容量",
  uploadPersonalButton: "上传个人素材",
  uploadingPersonal: "上传中...",
  favoriteAction: "收藏",
  unfavoriteAction: "已收藏",
  downloadOriginalAction: "下载原图",
  deleteAction: "删除",
  deletingAction: "删除中...",
  emptyTitle: "当前分类下暂无资产",
  emptyDesc: "前往生成工作台或自动化工作流创作后，图片将自动按目录归档到这里。",
  goGenerateLink: "去生成工作台",
  goFactoryLink: "去自动化工作流",
  consentModalTitle: "下载不含可见水印的原图声明",
  consentConfirmButton: "我已知悉并下载",
  consentCancelButton: "取消",
  traceWorkflowLabel: "工作流",
  traceStepLabel: "步骤",
  traceFolderLabel: "目录",
  closePreview: "关闭预览",
} as const

/** 管理后台校验与 UI 文案集中表（T16，铁律 ⑦） */
export const ADMIN_MESSAGE = {
  invalidPage: "分页参数不正确（page ≥ 1，pageSize 为 1–100）。",
  invalidUserStatus: "用户状态仅支持 active 或 disabled。",
  invalidPointsDelta: "积分调整值必须为非零整数，且不可导致可用余额小于 0。",
  insufficientAdjustBalance: "扣减后余额不足以覆盖已冻结积分，操作已拒绝。",
  userNotFound: "目标用户不存在。",
  routeNotFound: "模型线路不存在。",
  invalidPrice: "积分单价必须为非负整数。",
  announcementTitleRequired: "请填写公告标题（1–120 字）。",
  announcementContentRequired: "请填写公告内容（1–4000 字）。",
  saveFailed: "保存失败，请稍后重试。",
  loadFailed: "加载管理数据失败，请稍后重试。",
} as const

export const ADMIN_UI_COPY = {
  brandSuffix: "管理后台",
  navOverview: "业务总览",
  navUsers: "用户与客户",
  navMembers: "组织与成员",
  navPricing: "线路定价",
  navWorkflows: "工作流管理",
  navCdkeys: "CDKEY 批次",
  navDistributors: "分销管理",
  navPayouts: "提现审批",
  navReports: "经营报表",
  navAnnouncements: "系统公告",
  backToWorkspace: "返回前台工作台",
  logout: "退出后台",

  overviewTitle: "运营数据总览",
  overviewSubtitle: "查看平台注册客户、积分余额、模型线路定价与已发布工作流核心指标。",
  statUsers: "注册客户数",
  statActiveUsers: "正常账号",
  statWorkflows: "系统工作流",
  statTasks: "累计生成任务",
  statRechargeCny: "累计实付充值（元）",

  usersTitle: "客户与权限管理",
  usersSubtitle: "通过分页列表查询客户，维护账号启用状态、永久使用权限及后台积分调整（严格入账本）。",
  searchPlaceholder: "搜索手机号、邮箱或昵称",
  searchButton: "查询",
  statusAll: "全部状态",
  statusActive: "正常",
  statusDisabled: "已停用",
  colAccount: "账号 / 昵称",
  colStatus: "状态",
  colAccess: "使用权限",
  colPoints: "积分（余额/冻结）",
  colActions: "操作",
  permanentYes: "永久权限",
  permanentNo: "未开通",
  enableAction: "恢复正常",
  disableAction: "停用账号",
  grantPermanent: "开通永久权",
  revokePermanent: "取消永久权",
  adjustPointsAction: "调积分",
  adjustDialogTitle: "后台调整积分（写入 adjust 账本）",
  adjustDeltaLabel: "调整分值（正数增加，负数扣减）",
  adjustMemoLabel: "调整备注",
  adjustMemoPlaceholder: "例如：线下打款补发 / 异常回退",
  adjustConfirm: "确认调整",
  cancel: "取消",
  prevPage: "上一页",
  nextPage: "下一页",
  totalPrefix: "共",
  totalSuffix: "条记录",

  pricingTitle: "模型线路积分定价",
  pricingSubtitle: "后台按模型线路设置 1K / 2K / 4K 消耗积分，保存后前台下一次提交立即按新价扣减。",
  colRoute: "线路 / 模型",
  colBasePrice: "默认积分",
  col1k: "1K 积分",
  col2k: "2K 积分",
  col4k: "4K 积分",
  colEnabled: "状态",
  savePrice: "保存定价",
  saving: "保存中...",
  savedHint: "已生效：前台下次提交将按最新定价扣分。",
  enabledLabel: "启用",
  disabledLabel: "停用",

  workflowsTitle: "工作流目录与状态管理",
  workflowsSubtitle: "查看与维护全部系统品项工作流，支持快速发布/下架、调整排序权重与解锁积分。",
  publishAction: "发布上架",
  draftAction: "转草稿",
  deleteAction: "删除",
  stepsUnit: "步",

  announcementsTitle: "公告版本管理",
  announcementsSubtitle: "发布新版本公告时自动递增版本号，并记录审计日志。",
  announcementTitleLabel: "公告标题",
  announcementContentLabel: "公告正文",
  publishAnnouncement: "发布新版本公告",
  versionPrefix: "版本 v",
  activeBadge: "当前展示",
  historyBadge: "历史版本",
} as const

/** 多租户与成员隔离校验文案（T17 / T18） */
export const TENANT_MESSAGE = {
  invalidTenantId: "租户标识格式不正确。",
  invalidMemberRole: "成员角色仅支持 tenant_owner、tenant_admin、designer 或 viewer。",
  invalidInviteRole: "邀请角色仅支持 tenant_admin、designer 或 viewer。",
  invalidMaxUses: "邀请码最大使用次数须为 1 到 1000 的整数。",
  invalidQuota: "成员月度积分额度须为非负整数或留空（不限）。",
  invalidInviteCode: "请输入有效的机构邀请码。",
  inviteNotFound: "邀请码不存在或已失效。",
  invalidStorageKey: "存储对象路径格式不正确。",
  presignExpired: "资源访问链接已过期或签名无效。",
  memberManageForbidden: "只有机构管理员才能管理成员与邀请码。",
  workflowManageForbidden: "只有机构管理员才能管理本机构工作流。",
  viewerGenerateForbidden: "只读成员无权发起图片生成。",
  cannotDemoteLastOwner: "机构至少需要保留一位所有者。",
  roleEscalationForbidden: "当前角色无权修改更高权限成员。",
  invalidBillingMonth: "账单月份格式不正确（需为 YYYY-MM）。",
  invalidExportFormat: "导出格式仅支持 json 或 csv。",
  billingForbidden: "只有机构管理员才能查看或导出月度账单。",
} as const

export const ROLE_LABELS = {
  platform_owner: "平台所有者",
  tenant_owner: "机构所有者",
  tenant_admin: "机构管理员",
  designer: "设计师",
  viewer: "只读成员",
} as const

export const ORG_UI_COPY = {
  pageTitle: "组织与成员管理",
  pageSubtitle: "配置机构 RBAC 五角色权限、生成团队邀请码，并为每位成员设置月度积分消耗上限。",
  seatSummaryPrefix: "当前席位",
  membersHeading: "机构成员",
  invitesHeading: "团队邀请码",
  colMember: "成员账号 / 昵称",
  colRole: "角色",
  colDepartment: "部门",
  colMonthlyUsage: "本月已用 / 月度额度",
  colActions: "操作",
  unlimitedQuota: "不限",
  quotaPlaceholder: "留空为不限",
  departmentPlaceholder: "例如：设计部",
  saveMember: "保存",
  saving: "保存中...",
  removeMember: "移出",
  createInviteHeading: "生成新邀请码",
  inviteRoleLabel: "授予角色",
  inviteMaxUsesLabel: "可用次数",
  inviteExpireHoursLabel: "有效期（小时）",
  createInviteButton: "生成邀请码",
  creatingInvite: "生成中...",
  colCode: "邀请码",
  colUses: "已用 / 上限",
  colExpires: "过期时间",
  neverExpires: "永不过期",
  noMembers: "暂无成员记录。",
  noInvites: "尚未生成团队邀请码。",
  savedNotice: "成员配置已更新。",
  inviteCreatedNotice: "邀请码已生成，可复制发送给成员加入。",
} as const

/** 分销、佣金、提现与报表校验与 UI 文案（T23–T25，铁律 ⑦） */
export const DISTRIBUTION_MESSAGE = {
  distributorNotFound: "分销商不存在。",
  distributorAlreadyApplied: "当前账号已提交分销入驻申请。",
  distributorNotActive: "分销商尚未审核通过，暂不可操作。",
  invalidDistributorCode: "请输入有效的分销邀请码。",
  invalidReviewStatus: "审核状态仅支持 active、rejected 或 suspended。",
  invalidRate: "一级佣金比例须在 0 到 0.5 之间。",
  selfBindBlocked: "不可绑定自己的分销邀请码。",
  payoutBelowMinimum: "单次提现不能低于 100 积分。",
  payoutInsufficientSettled: "可提现已结算佣金不足（冻结期内佣金不可提现）。",
  payoutNotFound: "提现申请不存在。",
  payoutMustApproveFirst: "未审核通过的提现单不能直接打款。",
  payoutInvalidTransition: "当前提现单状态不允许此操作。",
  invalidDateRange: "查询日期范围不正确（格式 YYYY-MM-DD）。",
} as const

export const DISTRIBUTION_UI_COPY = {
  pageTitle: "分销商入驻与佣金管理",
  pageSubtitle: "审核分销商资格、发放专属邀请码与短链，实时监控三级佣金（15% / 5% / 2%）与反作弊拦截状态。",
  colDistributor: "分销商 / 邀请码",
  colLevel: "级别 / 费率",
  colStatus: "审核状态",
  colStats: "归因客户 / 佣金统计（冻结 / 已结 / 拦截）",
  colActions: "审核操作",
  statusPending: "待审核",
  statusActive: "已生效",
  statusRejected: "已驳回",
  statusSuspended: "已停用",
  approveAction: "通过审核",
  rejectAction: "驳回",
  suspendAction: "停用",
  settleMatureAction: "结算到期佣金（T+7）",
  settlingAction: "结算中...",
  emptyDistributors: "暂无分销商入驻记录。",
  shortLinkLabel: "短链",
  settledPrefix: "已结算",
  frozenPrefix: "冻结中",
  canceledPrefix: "已拦截",
  buyersSuffix: "位归因客户",
  updatedNotice: "分销商状态已更新。",
} as const

export const PAYOUT_UI_COPY = {
  pageTitle: "分销提现审批与打款对账",
  pageSubtitle: "仅 T+7 解冻后的已结算佣金可申请提现（≥100 积分）；严格遵循「审核通过 → 确认打款」两段流程。",
  exportCsvButton: "导出对账 CSV",
  colDistributor: "分销商",
  colAmount: "申请积分 / 金额（元）",
  colStatus: "状态",
  colCreated: "申请时间",
  colActions: "操作",
  statusRequested: "待审核",
  statusApproved: "已审核待打款",
  statusRejected: "已驳回",
  statusPaid: "已打款",
  approveAction: "审核通过",
  rejectAction: "驳回",
  payAction: "确认打款",
  emptyPayouts: "暂无提现申请记录。",
  actionSuccess: "提现单状态已更新。",
} as const

export const REPORTS_UI_COPY = {
  pageTitle: "经营报表与成本毛利看板",
  pageSubtitle: "实时复算营收、模型线路成本与毛利率（v_margin_daily），追踪分销佣金（v_distributor_daily）、租户排行与复购留存。",
  exportExcelButton: "导出 Excel（.xlsx）",
  tabMargin: "营收与毛利（按日 / 线路）",
  tabDistribution: "分销佣金报表",
  tabTenants: "租户消耗排行与留存复购",
  kpiRevenue: "累计营收（元）",
  kpiCost: "模型成本（元）",
  kpiProfit: "毛利润（元）",
  kpiMarginPct: "综合毛利率",
  kpiRepeatRate: "复购留存率",
  kpiReconcileDiff: "流水对账误差",
  colDay: "日期",
  colProvider: "线路 / 模型",
  colImages: "出图张数",
  colRevenue: "营收（元）",
  colCost: "成本（元）",
  colProfit: "毛利（元）",
  colMargin: "毛利率",
  colLatency: "平均耗时",
  colDistributor: "分销商",
  colOrders: "分销单数",
  colCommission: "佣金（已结 / 冻结）",
  colTenant: "租户",
  colConsumed: "消耗积分",
  colRecharge: "实付充值（元）",
  colActiveOrders: "有效付费单",
  emptyRows: "当前统计周期暂无记录。",
} as const

export class AppError extends Error {
  // 显式声明字段，不用 TS 参数属性（constructor(readonly x: T)）
  // 原因：参数属性在 Node --experimental-strip-types / 部分 strip-only 运行时不被支持
  readonly code: ErrorCode
  readonly detail?: string

  constructor(code: ErrorCode, detail?: string) {
    super(detail ?? ERROR_MESSAGE[code])
    this.name = "AppError"
    this.code = code
    this.detail = detail
  }
  get status(): number {
    return ERROR_STATUS[this.code]
  }
  toJSON() {
    return { error: this.message, code: this.code }
  }
}

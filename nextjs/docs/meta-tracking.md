# GA4、Google Ads、Meta 与 TikTok 广告测量

本说明维护网站询盘的当前测量配置，更新于 2026-12-18。适用于产品页、网站表单与联系入口点击。

## TikTok Pixel 和 Events API

- 仅在生产环境的公共页面加载 Pixel。首次加载调用一次 `ttq.page()`，之后由 [TikTok 的单页应用支持](https://ads.tiktok.com/help/article/about-single-page-application-pageview-measurement-for-tiktok-pixel)记录站内 URL 变化。邮件偏好、内部工具和授权页不加载 Pixel。
- 询盘入库后，浏览器收到成功响应才发送 [`Lead`](https://ads.tiktok.com/resources/help/article/how-to-adopt-tiktoks-updated-standard-events)。服务端仅在 `created: true` 时通过独立的 `after()` 任务发送同名事件，双方共用询盘 UUID 作为 [`event_id` 去重参数](https://ads.tiktok.com/help/article/event-deduplication?lang=en)。页面浏览不走服务端。
- 服务端只发送事件信息、去除查询串和片段的表单页面地址，以及可用的 IP、浏览器 User-Agent 和经过格式校验的现有 `_ttp`、`ttclid` Cookie。不会发送表单字段或邮箱、电话散列。浏览器手动 Lead 只传事件 ID。Pixel 的自动采集由 TikTok 后台配置管理，变更前应复核隐私告知。现有 Google 测量选择只控制 Google。
- [Events API](https://github.com/tiktok/gtm-template-eapi/blob/main/template.tpl) 单次投递限时 4 秒，无自动重试。HTTP 成功且响应 `code` 为 0 才视为接收。失败仅记录固定提示和可用的数字状态码，不影响询盘和邮件任务。
- 修改环境变量后需重新构建部署。Playwright 使用测试 Pixel ID 并拦截外部脚本。发布后用 TikTok Pixel Helper 和事件管理工具核对真实访问、询盘和去重结果，避免在事件生成器中重复绑定同一个表单。

## Google Ads 基础标签与原生增强型转化

生产公共页面共用一个 Google 标签，默认连接 GA4 数据流 `G-854G1RXBJM` 和 Google Ads 目标 `AW-18518055702`。邮件偏好和内部操作页面排除在外。

- 当配置 `NEXT_PUBLIC_GOOGLE_ADS_LEAD_LABEL` 后，Google Ads 配置自动启用 `allow_enhanced_conversions: true`；询盘成功入库后在浏览器端对邮箱（按 Google 规则规范化 Gmail 点号和 `+` 别名）及带显式 `+`/`00` 前缀的 E.164 国际 WhatsApp 号码进行 SHA-256 散列，通过 `gtag('set', 'user_data', ...)` 与 `gtag('event', 'conversion', { send_to: 'AW-18518055702/<LABEL>', transaction_id: event_id })` 发送原生 Google Ads 转化，并随即清空 `user_data` 避免后续 GA4 事件继承。
- 未配置 `NEXT_PUBLIC_GOOGLE_ADS_LEAD_LABEL` 时，保持现有 GA4 `generate_lead` 导入路径不变，避免重复计数。在 Vercel Production 启用该变量前，须先核对隐私说明并在 Google Ads 后台接受增强型转化条款；先将原生网站转化设为**次要操作（Secondary）**核对诊断接收，确认正常后再逐个切换在投广告系列目标，并核查自定义目标（自定义目标里的次要操作仍可能参与出价，仅降级 GA4 操作不足以防止双计）。
- 当访客在页脚或横幅中显式拒绝 Google 测量时，不设置 `user_data`，但保留符合 Consent Mode v2 的无 Cookie 转化建模信号。

Google Consent Mode v2 按访问地区应用默认值。欧洲经济区、英国和瑞士的 `analytics_storage`、`ad_storage`、`ad_user_data` 默认拒绝，其他地区默认允许。所有地区均关闭个性化广告和 Google Signals。首次访问可允许或拒绝 Google 测量，之后可从各语言页脚更改。选择立即生效，保存在当前来源的 localStorage，下次加载时先恢复选择，再配置两个目标。`localStorage` 写入失败时，在当前文档内保留并尊重该选择，包括站内单页导航和提交询盘。广告存储被拒绝时采用数据遮盖，并为同域链接启用 Google 的 URL passthrough。[Google 同意模式说明](https://developers.google.com/tag-platform/security/guides/consent)

2026-11-18 在本次修复部署前读取正式站联系页的公开追踪脚本，已确认其中同时包含 `G-854G1RXBJM` 和 `AW-18518055702`。成功询盘沿用 GA4 的 `generate_lead` 导入路径。广告后台仍有三项待有权限的账号核对：

- 在 Google 标签诊断中查看 `AW-18518055702` 的正式站信号，并确认广告账号已启用自动标记、已关联上述 GA4 数据流所属的属性。
- 在转化操作中核对 GA4 属性 `realismthrift` 和事件名 `generate_lead`，确认导入的操作已设为主要转化。[Google Ads 的 GA4 导入说明](https://support.google.com/google-ads/answer/2375435?hl=zh-Hans)
- 检查投放中广告系列实际使用的目标，特别是记录同一次表单成功的原生网站转化。自定义目标中的次要操作也可参与出价。每个广告系列只选一个操作衡量成功询盘，核对询盘数时按该操作筛选。[Google Ads 转化目标说明](https://support.google.com/google-ads/answer/10995103?hl=zh-Hans)

Google 示例中的 `event_callback` 和 `event_timeout` 用于发送事件后跳转。本站表单异步提交，并在当前页面渲染确认信息，成功事件直接进入已有 Google 标签的队列，显式发送到 GA4 流。Google Ads 通过已关联的 GA4 属性导入 `generate_lead`。投放归因还需在 Google Ads 核实自动标记、关联状态和广告系列使用的转化目标。[Google Ads 的 GA4 导入说明](https://support.google.com/google-ads/answer/2375435?hl=zh-Hans)

## 多语言测量

所有语言复用本页记录的 GA4、Meta Pixel/CAPI 和事件契约，按实际页面路径区分访问（例如 `/id`、`/id/contact-us`）。仅翻译表单显示文案，不翻译产品/数量提交值或事件名，不向 GA4 增加联系字段及国家自由文本。路由、营销参数保留、SEO 与浏览器验证范围统一见[多语言说明](internationalization.md)。

## 联系入口、漏斗与来源归因

- `whatsapp_click`、`email_click`、`phone_click` 只匹配网站销售号码和销售邮箱，排除博客分享及隐私联系链接。原生鼠标、键盘 Enter 和中键激活由一个委托监听器记录，不阻止跳转。参数仅为 `placement`（floating、footer、header、inquiry_form、inquiry_error、page_content）及 `page_path`，不发送链接地址、预填消息或联系方式。
- `inquiry_start` 在表单首次修改时记录一次；`inquiry_error` 记录 API 拒绝、限流、服务端错误或网络错误，仅发送固定错误类别。原生必填校验失败不计入该 API 错误事件。两者包含固定表单名、default/sidebar 变体和页面路径，不含字段内容。重试不重复记录开始事件。
- 这些事件是微转化，不能替代 `generate_lead`，也不触发 Meta `Lead`。GA4 的增强型衡量可能另外产生通用 click/form 事件，报表请按本节明确事件名筛选，不把两套事件相加。需要按入口、表单变体和错误类别分析时，在 GA4 注册事件级自定义维度 `placement`、`form_variant`、`error_type`。
- 初始化 Google 标签前，页面地址仅保留唯一、格式有效的 `gclid`、`gbraid`、`wbraid`。页面片段和其他查询参数排除，来源页地址去除所有查询参数及片段。两个目标在首次配置时收到同一落地地址，客户端导航更新当前地址。有效的 UTM 白名单另行映射为 GA4 的 campaign 字段。
- 广告链接使用非个人化营销 slug，例如 `?utm_source=facebook&utm_medium=paid_social&utm_campaign=october-bags&utm_content=video_1`。仅接受 1–100 位 ASCII 字母、数字、下划线、连字符，拒绝重复参数及连续 7 位以上数字。不要把姓名、客户编号或联系方式写入营销参数。Google 标签按有效同意状态管理其测量 Cookie，站点只在 localStorage 保存 Google 测量选择。
- 回归测试拦截 Google/Meta 网络传输，验证命令队列、来源字段、隐私边界、入口计数与成功后焦点。它不证明 GA4 生产报表已归因；上线后以真实带 UTM 的访问确认来源/媒介/广告系列，并检查事件级维度。不要向生产属性发送合成询盘。

## SEO 配置维护

- robots 的唯一来源为 `app/robots.ts`；`/search` 保持可抓取并在页面输出 noindex。
- sitemap 静态日期按实质内容变更维护，不按构建时间更新。2026-10-29 已核对现有提交历史；颜色、焦点和测量调整不刷新所有页面日期。
- 2026-11-06 已将 Vercel 现有裸域名 `realismthrift.com` → `www.realismthrift.com` 跳转从 307 改为 308，平台 API 已确认 `redirectStatusCode=308`。域名和 DNS 保持原样；线上根路径及带路径/UTM 的请求均已验证返回 308，Location 保留路径和参数。

## 2026-10-29 实施与验证记录

- 已增加销售联系入口事件及询盘开始/失败事件，补齐 UTM 白名单归因；询盘成功后焦点移至成功标题。
- WhatsApp 文字按钮统一使用深绿色，默认/悬停配白字对比度分别为 5.42:1、7.08:1。
- 删除重复的 `public/robots.txt`，保留动态规则；校正 sitemap 的实质内容更新日期。没有新增独立审计报告，相关维护说明集中在本文。
- 验证通过：相关 6 组单元测试共 107 项、生产模式桌面与手机浏览器测试共 18 项、修改文件 ESLint、TypeScript 与生产构建。浏览器测试拦截询盘 API 和广告传输，没有发送合成生产询盘。
- 本地生产服务验证：robots 与 sitemap 返回 200；裸域名根路径及带 UTM 的联系页返回 308，目标路径和参数保留。
- 以上为 2026-10-29 的代码与本地验证记录；平台跳转已于 2026-11-06 调整，见上文。GA4 实际来源报告及新增自定义维度仍需按真实流量核对。

## GA4 询盘关键事件

- GA4、Google Ads 与 Meta 均只在 Production 加载，复用构建时的 `NEXT_PUBLIC_META_ENVIRONMENT`；Preview 和本地开发不加载生产统计标签。CI 已显式模拟 production 并拦截统计传输。

- 生产属性：`realismthrift`，Property ID `534735463`；Web 测量 ID：`G-854G1RXBJM`。
- 浏览器只在 `/api/send` 返回 HTTP 成功且 `ok: true` 后发送 `generate_lead`。校验失败、入库失败或网络错误不发送成功事件。
- 在 GA4 Admin → Data display → Events 中，将 `generate_lead` 标记为关键事件，计数采用 **Once per event**。事件被接收不等于已标记为关键事件。
- GA4 的询盘事件名为 `generate_lead`；Meta 的标准事件名为 `Lead`。不要在 GA4 中另建同义的 `Lead` 关键事件，也不要在没有业务触发逻辑时标记 `qualify_lead`、`close_convert_lead`。系统内置 `purchase` 保留默认行为。
- GA4 参数仅包含表单名称、产品选项、数量选项和页面路径，不传姓名、邮箱、电话、WhatsApp、国家自由文本或留言。国家字段仍保存在业务询盘中。
- 属性报表时区为 `America/Los_Angeles`。与 Supabase 对账时须用相同时区和日期，并留出报表处理时间。
- 关键事件标记只影响之后的数据，不追溯修改历史计数。历史询盘测量可查看 `generate_lead` 的 Event count。
- 当前仅使用浏览器 GA4 上报，没有 Measurement Protocol 或持久测量队列。拦截、网络中断和报表延迟都可能造成与数据库记录数不同；Supabase 是业务询盘记录的依据。

官方说明：[标记关键事件](https://support.google.com/analytics/answer/13128484)。

## 事件链路

- `/api/send` 先持久化询盘与邮件 outbox，再进行现有的限时 Meta CAPI 上报并返回成功。邮件任务通过 Next.js `after()` 在响应结束后处理，邮件变慢或失败不会阻塞浏览器成功响应；失败邮件继续由定时任务恢复。
- 生产公共页面发送浏览器 `PageView`，客户端站内导航继续记录页面访问。
- 服装、鞋、包三个产品页及其各语言版本发送浏览器 `ViewContent`，参数只含固定英文产品类别。每次进入产品页记录一次，仅改变查询参数时不重复发送。
- 点击销售 WhatsApp、邮箱或电话链接时，现有委托监听器发送浏览器 `Contact`，不附带链接、预填文本或联系方式参数。联系点击与产品浏览用于衡量漏斗，服务端 CAPI 只发送成功询盘 `Lead`。[Meta Pixel 标准事件参考](https://developers.facebook.com/documentation/meta-pixel/reference/)
- 询盘首次成功入库（`created:true`）后，服务端发送标准 `Lead`，接口返回 `event_id`；浏览器收到成功响应后使用同值 `eventID` 发送 `Lead`。
- 两端均使用这次询盘的 `submissionId`。相同提交在响应丢失后重试，数据库复用询盘，测量继续复用同一个 ID。
- `createInquiry()` 返回 `created:false` 的幂等重放不再调用 CAPI，仅新增一行 `skipped / duplicate_submission` 日志。接口仍返回相同事件 ID，邮件 `after()` 和浏览器 Pixel 行为保持原样；并发相同提交也由数据库的 created 结果决定谁发送。
- 首次入库后若 CAPI 失败、缺配置或进程中断，之后重提同一 submissionId 不会补发；修复配置或部署前已有的询盘也不例外。当前没有自动补发机制。不能只根据投递次数判断转化计数，Meta 实际去重率须在事件管理工具确认。
- 2026-12-11：Meta CAPI Graph API 版本从 `v21.0`（2027-01-21 停用）升级为 `v27.0`。
- CRM 合格线索须由销售核验结果触发。`Purchase` 须由实际成交记录触发，并提供真实金额和币种。目前网站表单没有这两个业务触发点；新增 `public.inquiries` 的可空点击 ID 字段（`gclid`、`gbraid`、`wbraid`、`fbclid`、`fbc`），用于在未来销售核验或成交后向 Google Ads / Meta CAPI 回传离线转化。[Meta 服务器事件参数](https://developers.facebook.com/docs/marketing-api/conversions-api/parameters/v25.0/)

关键文件：`app/api/send/route.ts`、`components/InquiryForm.tsx`、`components/Analytics.tsx`、`lib/google-ads.ts`、`lib/ad-click-ids.ts`、`lib/meta-pixel.ts`、`lib/meta-capi.ts` 和 `lib/meta-capi-log.ts`。

## 匹配参数与数据边界

| 参数 | 来源及处理 |
| --- | --- |
| `fbp` | 校验已有 `_fbp` Cookie 后按原值发送。 |
| `fbc` | 校验已有 `_fbc` Cookie 及当前文档捕获的 `metaFbc` 请求备用值，按点击时间选择较新值，按原值发送；同时间优先 Cookie。 |
| `em` | 成功入库后，将邮箱去除首尾空格、转小写，计算 SHA-256；仅散列值进入 CAPI。 |
| `ph` | 仅明确带 `+` 或 `00` 的号码可参与校验；通过后将规范化国际号码去掉 `+`，对剩余数字计算 SHA-256。 |
| `client_ip_address` / `client_user_agent` | 经检查的原始技术参数，不散列。 |
| `event_source_url` | 公共页面地址，服务端去除查询参数、片段与凭据。 |

浏览器 Pixel 的手动 Lead 参数仅包含固定的询盘名称和白名单产品类别；自动配置关闭，不把表单联系字段加入 Pixel 或 GA4 参数。CAPI 不接收明文邮箱、电话、姓名、公司、国家或留言内容。散列值也不返回浏览器。

表单告知与 `/privacy-policy` 已说明向 Meta 分享邮箱和有效国际 WhatsApp 号码的散列值。Supabase 询盘与邮件处理保持原有数据用途，不回传历史询盘。

## 真实广告点击保存

Pixel 的内联初始化代码先检查当前落地 URL 的 `fbclid`，再加载外部 Meta SDK，因此 SDK 被阻止时仍可保存落地标识。

- 仅在 URL 中存在格式合格的真实 `fbclid` 时创建 `_fbc`，不为普通访问随机生成点击标识。
- 使用 `fb.1.<首次捕获的毫秒时间>.<fbclid>`，Cookie 设置 `Path=/`、`SameSite=Lax`、90 天 `Max-Age`；HTTPS 页面额外设置 `Secure`。
- 同一个点击标识保留已有时间，新广告点击才更新。普通页面跳转继续使用已有 Cookie。
- Cookie 被浏览器禁止时跳过保存，避免影响网站和询盘提交。

2026-10-20 最小容错修复：

- 捕获函数在文档加载、客户端路径/查询参数变化及表单提交前执行。重复读取同一个 URL 点击不会重置首次捕获时间，也不会用旧落地 URL 覆盖其他标签页更新的较新 Cookie。
- `_fbc` 读取/写入失败时，已捕获的值仍保留在当前文档内存；表单以可选 `metaFbc` 字段传给 `/api/send`。服务端独立校验类型、长度、格式及时间（允许最多 5 分钟时钟偏差），格式不合格则省略，不能阻断询盘。
- 同名 Cookie 不再按出现顺序取第一个，改取较新的有效点击。备用值也参与比较，同时间优先 Cookie；不修改 `fbp` 的选择规则。
- `metaFbc`、`gclid`、`gbraid`、`wbraid` 不进入邮件、CAPI 投递日志或 GA4，也不返回客户端响应；仅对首次成功入库（`created:true`）的询盘以最佳努力方式更新到 `public.inquiries` 的可空归因列（见 `migrations/202612110001_inquiry_ad_click_ids.sql`，建议先应用迁移再部署采集代码）。Google 点击 ID 遵循与 Google Consent Mode v2 一致的有效同意状态：访客未显式允许前不写 `sessionStorage`，仅在内存中维持单页导航；显式允许后才同步到 `sessionStorage`；显式拒绝或位于默认拒绝地区（EEA/UK/CH）且未选择时，服务端同时忽略请求体与历史 `_gcl_aw`/`_gcl_gb` Cookie，不落库 Google 点击 ID。每次带 Google 点击 ID 的新落地页都会整组替换此前点击标识，不混合不同广告点击。未观察到 `fbclid` 且无已有有效值时不生成 `fbc`。
- 内存备用值仅覆盖当前文档生命周期；若 Cookie 保存失败后发生整页刷新、跨文档跳转或关闭页面，且新页面没有点击参数，则仍无法恢复。此次未增加持久存储或外部 SDK。

## 电话匹配规则

服务端使用精确锁定版本的 `libphonenumber-js/max`，不指定默认国家，严格解析后调用 `isValid()`。

| 输入情况 | 结果 |
| --- | --- |
| `+1 (650) 555-1212` | 通过国际号码规则后，对 `16505551212` 散列。 |
| `0016505551212` | 开头 `00` 转为 `+`，其余流程相同。 |
| 缺少 `+` / `00` 的裸数字或本地号码 | 省略 `ph`，即使填写了国家也不猜区号。 |
| 无效区号、号段或长度 | 省略 `ph`。 |
| 文字、分机或多个号码 | 省略 `ph`，避免提取或拼接成另一个号码。 |

保留意大利等号码中的有效国内前导零，不对号码做全局去零。上述校验针对号码计划，不检查是否开通 WhatsApp。电话不符合匹配规则时，原询盘仍保存，邮箱及其他匹配参数继续发送。前端仅增加区号提示，不增加阻止本地号码提交的格式限制；原有必填规则保持不变。

## 环境配置

生产 Pixel：`1661409812003549`。

| 变量 | 行为 |
| --- | --- |
| `NEXT_PUBLIC_ANALYTICS_ENABLED` | `false` 同时关闭 GA4、Google Ads、Meta、TikTok 和询盘广告点击标识的采集与保存。 |
| `NEXT_PUBLIC_GOOGLE_ADS_ID` | Google Ads 基础标签 ID；默认 `AW-18518055702`，自动化测试使用测试 ID。 |
| `NEXT_PUBLIC_GOOGLE_ADS_LEAD_LABEL` | 可选的 Google Ads 原生网站 Lead 转化标签（`AW-XXXX/` 后的部分）。配置后启用增强型转化和原生 `conversion` 事件；留空保持仅 GA4 导入。 |
| `NEXT_PUBLIC_GA_ID` | GA4 Web 测量 ID，留空使用 `G-854G1RXBJM`。关键事件标记与计数方式在 GA4 后台维护。 |
| `VERCEL_ENV` | 仅 `production` 启用 GA4、Google Ads、Meta 和 TikTok。Vercel 自动设置，本地和 Preview 默认关闭。 |
| `NEXT_PUBLIC_TIKTOK_PIXEL_ID` | TikTok Pixel ID，生产值为 `DCIFKQBC77U9SFP4FR80`。缺失或格式无效时关闭 TikTok 两端上报。 |
| `TIKTOK_EVENTS_API_ACCESS_TOKEN` | 仅限 Production 的服务端 Secret。缺失时跳过 TikTok 服务端上报，浏览器 Pixel 仍可运行。 |
| `NEXT_PUBLIC_META_ENVIRONMENT` | 由 `next.config.ts` 从构建时的 `VERCEL_ENV` 派生，确保浏览器环境隔离；无需单独配置。 |
| `NEXT_PUBLIC_FB_PIXEL_ID` | 数字格式的 Pixel ID；空值回退到生产 ID，无效值禁用 Pixel。环境隔离仍然适用。 |
| `META_CAPI_ACCESS_TOKEN` | 仅服务端读取的生产密钥。缺失时跳过 CAPI，询盘仍成功。 |

完整变量模板见 [环境示例](../.env.example)。真实密钥只保存在本地环境或部署平台。修改公开变量或构建时环境后，需要重新构建部署。

2026-11-06 已将 `META_CAPI_ACCESS_TOKEN` 从 Config 转为 Secret，平台 API 确认 `type=sensitive`、`visibility=secret`，仍仅限 Production。保留原值以避免中断现有 CAPI；这不是 Token 轮换，也不会撤销过去已取得的值或改写旧部署的环境快照。

## 投递与失败处理

- 同一次 CAPI 调用最多两次尝试，共享约 4 秒等待预算；超时、网络错误、HTTP 429 和 5xx 可有限重试。
- 重试复用完全相同的请求体，包括事件 ID 与发生时间；遇到较长的 `Retry-After`，预算不足则停止。
- 参数和 Token 的常见 4xx 错误不重试。HTTP 成功仍须确认 `events_received === 1`，不能仅凭 HTTP 200 标记投递成功。
- `public.meta_capi_delivery_logs` 每次已入库请求对应独立日志 UUID，先尽力写入 started，再用同一 UUID upsert 完整终态；重复提交直接记录 skipped，不覆盖首次日志。`event_id` 不唯一。
- 日志保留实际 Pixel、Graph 版本、事件时间、匹配字段存在性布尔值、总耗时及最多两次 HTTP 尝试摘要。第一次 503 后第二次成功时，顶层为 sent，attempts 仍保留第一次失败。
- 日志不存 Token、Supabase 密钥、原始请求/响应体、联系信息、匹配散列、IP、UA、来源地址或 Cookie 值。追踪 ID 只接受限定字符和长度，错误名与字段均采用白名单。
- 开始和终态写入各有 1500ms 预算并中止超时 I/O，正常最多额外等待约 3 秒，重复提交最多约 1500ms；数据库等待不占发送器 4 秒预算。日志失败仅输出安全控制台错误，不阻断询盘响应，也不会重发 CAPI。
- 测量失败不改变已接受的询盘结果。CAPI 采用有限重试，没有持久测量队列；进程中断或持续故障仍可能导致漏报。邮件有独立的持久 outbox 与定时重试，参见[询盘部署说明](../supabase/README.md)。

| 日志状态 | 含义 |
| --- | --- |
| `started` | 终态尚未保存；可能执行中、进程中断或终态存储失败，发送结果未知。 |
| `sent` | HTTP 2xx 且 `events_received === 1`，表示 Meta 已接收批次，不保证归因、转化或去重。 |
| `skipped` | 无 HTTP 尝试，原因包括 disabled、missing_token、missing_pixel、invalid_event_id、duplicate_submission。 |
| `failed` | 发送失败、预算耗尽、无效成功响应或意外异常；网络超时下 Meta 是否接收仍可能未知。 |

`attempt_count` 为正常终态的实际 HTTP 次数（0–2），与 attempts 数组长度相同；started 或发送器意外抛出时为 null，不能当作 0。日志与 Meta 投递无法原子提交，可能只有 started 或完全缺日志。尝试明细在内存收集，进程硬中断时可能丢失。日志跟随关联询盘级联删除，沿用现有保留期；日志行数与 HTTP 尝试数均不代表转化数。

新日志表须先 apply migration，再部署应用代码。Dashboard 查看和 RLS/权限验证见[部署说明](../supabase/README.md#meta-capi-delivery-logs)。

## 验证与上线检查

在 `nextjs/` 下运行：

```powershell
pnpm test:unit
pnpm exec tsc --noEmit
pnpm exec playwright test tests/analytics.spec.ts --project=chromium --project=mobile-chromium --workers=2
```

Playwright 的本地服务器模拟生产环境，使用测试 GA4 和 Google Ads ID；测量回归用例拦截 Google、Meta 传输及询盘 API。不要去掉这些拦截后向生产数据集发送合成转化。

浏览器验证涵盖成功/失败询盘、延迟 Google 脚本时保留事件、国家自由文本排除、真实落地参数跨页面保留、失败后重试复用 ID、缺区号仍可提交及私有页面排除。服务端单元测试覆盖慢邮件不阻塞成功响应、后台邮件异常隔离、入库失败不安排邮件任务，以及邮箱/电话散列规则。每次改动应重新运行相关检查，不沿用历史批次的测试数量或构建结论。

这些测试使用模拟依赖，不证明 Meta 后台已接收生产 Lead。部署后需确认：

1. Vercel 生产部署的 Git SHA 与已推送修复一致，生产 Token 已配置。
2. Meta 测试事件中的浏览器 `eventID` 与服务端 `event_id` 一致。
3. 使用真实广告点击产生的询盘核对 `fbc`，并核对邮箱与有效电话匹配字段；普通访问没有 `fbc` 是预期行为。
4. 按修复部署后的独立日期窗口查看去重率、参数覆盖率和事件匹配质量，不用修复前的混合历史窗口判断效果。
5. 在 GA4 中确认 `generate_lead` 的星标与 Once per event 计数；用修复后的真实询盘核对事件报告，不能只看首页关键事件卡片。


### 2026-11-13 多语言审计修复

- 电话匹配先将阿拉伯及波斯数字规范化为 ASCII，再执行原有国际号码校验；不推断国家、不阻断询盘。
- 各语言页面提交的询盘统一使用英文回执。首次发送和重试均使用任务中保存的主题、英文 v1 模板及同一幂等键。
- 首页动态数据使用完整消息及命名参数，修正五语漏译；修正法语履约承诺、西/法/阿/越的售后及行业术语。
- sitemap 对 CMS 失败抛错，避免缓存缺少博客的不完整成功结果；按语言和页面维护实质内容修改日期，不使用部署时间。

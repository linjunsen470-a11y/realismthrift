# RealismThrift 官网交接

交接核对日期为 2026-12-18。只维护博客的同事需要 Sanity 成员权限，日常编辑无需获取网站密钥。维护官网的同事另需 GitHub、Vercel、Supabase 和 Resend 的对应项目权限。

## 本地只维护 nextjs/.env.local

在仓库根目录使用 Node.js 24 和 pnpm 12.18.0。已有配置时直接使用。新机器从密码管理器安全接收配置，或按下列命令生成空模板再填入授权的值。

```powershell
if (!(Test-Path nextjs/.env.local)) {
  Copy-Item nextjs/.env.example nextjs/.env.local
}
Set-Location nextjs
pnpm install --frozen-lockfile
pnpm dev
```

本地打开 http://localhost:3000 。配置修改后重启。不要把真实文件放入 Git、PR、邮件或共享网盘。交接代码用干净的 Git 检出，单独授权所需密钥。不要把整个工作目录打包。

| 用途 | 核对方法 |
| --- | --- |
| [配置模板](nextjs/.env.example) | 按分组核对变量名。应用不再使用额外的开发信环境文件。只有公开信息能使用 `NEXT_PUBLIC_` 或 `SANITY_STUDIO_`。 |
| [Vercel 生产配置](https://vercel.com/linjunsen470-a11ys-projects/realismthrift/settings/environment-variables) | 根目录为 `nextjs`。平台独立保存部署配置，Git 不携带本地值。环境变量变更后重新部署。不要把整份本地文件上传到 Preview 或 Production。 |
| 官网与邮件 | 生产 `APP_URL`、`OUTREACH_SITE_ORIGIN` 使用 https://www.realismthrift.com 。本地调试邮件偏好时将后者设为本地地址。使用真实 Supabase 和 Resend 凭据提交表单会写库并发信，应使用测试项目或拦截请求。 |
| Supabase | 询盘使用 `SUPABASE_URL` 和服务端 `SUPABASE_SECRET_KEY`。`SUPABASE_SERVICE_ROLE_KEY` 是可选的备用凭据。已有历史邮件链接依赖 `OUTREACH_RATE_LIMIT_SECRET` 保护重新订阅请求的限流键。 |
| 投放 | [广告测量指南](nextjs/docs/meta-tracking.md)覆盖 Google、Meta 和 TikTok。本地不要设置 `VERCEL_ENV=production`。Vercel 注入部署标识，Next 配置派生 `NEXT_PUBLIC_META_ENVIRONMENT`。保留当前 Google Ads 转化标签选项，避免重复计数。 |

## Sanity CMS

1. 管理员在 [Sanity 项目](https://www.sanity.io/manage/project/unxd1ije) 邀请同事的个人工作账号并按需授予编辑发布权限。接受邀请后使用同一账号登录 [RealismThrift Studio](https://realismthrift.sanity.studio/)。项目 ID 为 `unxd1ije`，数据集为 `production`。已确认已发布内容可公开读取，写入仍需权限。
2. 在 Structure 打开 Post，关联 Author 和 Category，检查 slug、发布时间、封面、图片替代文字、正文与 SEO。用 Presentation 预览，确认后再 Publish。可用已有文章验证权限，无需为交接发布测试文章。
3. 正式站通过 `/api/revalidate` 接收 Sanity 发布通知，签名与 `SANITY_REVALIDATE_SECRET` 对应。若页面没有更新，先查发布时间与 Webhook 投递，再看缓存，兜底缓存为 24 小时。
4. 本地调试另开终端，在 `sanity/studio-realismthrift` 执行 `pnpm install --frozen-lockfile` 和 `pnpm dev`，访问 http://localhost:3333 。Studio CLI 从同一文件仅读取 `SANITY_STUDIO_PREVIEW_ORIGIN`，默认 http://localhost:3000 。本地 Studio 仍连正式数据集，发布会影响线上内容。
5. 官网用 `NEXT_PUBLIC_SANITY_STUDIO_URL` 定位 Studio，预览使用 `SANITY_API_READ_TOKEN` 和 `NEXT_PUBLIC_SANITY_VISUAL_EDITING`。仅需要运行写入脚本的维护者才需 `SANITY_API_EDITOR_TOKEN`。修改模型或查询后按 [Studio 说明](sanity/studio-realismthrift/README.md) 生成类型。

## Supabase 数据字典

[打开表编辑器](https://supabase.com/dashboard/project/tjbeeackrjpojejxhnzq/editor)。项目为 `tjbeeackrjpojejxhnzq`。以下按线上 `public` 元数据核对，11 张表均开启 RLS。除回执事件以外，各表主键均为 `id`。请使用个人账号授权访问。不要为交接关闭 RLS 或共享服务端密钥。

| 询盘主流程 | 用途和关联 |
| --- | --- |
| `inquiries` | 每条有效询盘一行。`submission_key` 供幂等重试，记录联系信息、产品、数量、来源页和可选广告点击标识。默认保留 24 个月。 |
| `inquiry_email_jobs` | `inquiry_id → inquiries.id`。每次询盘创建销售通知和客户英文确认两项任务。检查 status、attempt_count、next_attempt_at 和 resend_email_id。 |
| `resend_webhook_events` | 主键 `svix_id` 去重。`job_id → inquiry_email_jobs.id` 可为空，按 email_id 和 event_type 核对回执。 |
| `meta_capi_delivery_logs` | `inquiry_id → inquiries.id`。按尝试记录 Meta 投递结果，event_id 可能重复。统计询盘以 inquiries 为准。TikTok 不写入此表。 |

网站通过 `POST /api/send` 调用 `create_inquiry_with_email_jobs`，先保存询盘与邮件任务，再在响应结束后发送邮件。若客户未收到确认，按上表从询盘查到任务和回执，核对 Resend 的 `/api/webhooks/resend` 与 `RESEND_WEBHOOK_SECRET`。不要重复提交客户资料来测试。

已只读确认两个 Cron 任务启用。`retry-inquiry-emails` 每 15 分钟检查到期任务，必要时调用 `/api/internal/inquiry-email-retries`，Vault 中的密钥须与 `INQUIRY_RETRY_SECRET` 一致。`cleanup-expired-inquiries` 按 `17 2 * * *` 清理过期记录。详见 [部署与重试说明](nextjs/supabase/README.md)。

| 保留的表 | 用途和边界 |
| --- | --- |
| `outreach_contacts` | 历史联系人、订阅状态、拒收限制和偏好版本。 |
| `outreach_messages` | 通过 contact_id 关联联系人，保留历史邮件和订阅确认投递状态。 |
| `outreach_events` | contact_id、message_id 关联联系人和消息，记录偏好事件和限流信息。details 可能含敏感数据。 |
| `outreach_preference_tokens` | contact_id 关联联系人，记录确认令牌散列、版本、有效期和使用状态。 |
| `rt_leads` | 历史开发线索、验证与联系状态。与官网主动询盘分开。 |
| `salesmartly_webhook_test`、`sanmuzuo_b2b_leads` | 同一项目中的独立测试及其他业务表。官网不读写，交接时不要导出或清理。 |

<details>
<summary>只读查看字段类型、可空性和外键</summary>

在 Supabase SQL Editor 运行以下查询，只返回结构信息。

```sql
select table_name, column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public'
order by table_name, ordinal_position;

select conrelid::regclass as source_table, pg_get_constraintdef(oid) as definition
from pg_constraint
where connamespace = 'public'::regnamespace and contype in ('p','f','u')
order by 1, 2;
```

</details>

## 旧插件下线边界

本次移除 ChatGPT MCP、操作员 OAuth、Gmail 开发信、Reoon 验证、发送任务源码和私有插件。保留 `/email-preferences`、一键退订和用户主动申请的确认流程，以及它们依赖的 `outreach_execute`、偏好函数和[历史迁移](nextjs/supabase/migrations)。交接现有项目无需重放迁移。

合并代码不会自动停掉仓库外已部署的任务。由原管理员核对 Cloud Scheduler、Cloud Run Jobs、Google 授权、ChatGPT 连接和 Reoon 密钥。确认没有其他消费者后再停用相应任务和凭据。不要停用上述询盘 Cron、Resend 或退订功能。

Vercel Production 仍有旧的 `OUTREACH_*` 配置。合并后先确认线上已切换至新版本，再核对发送开关、操作员、OAuth、Google、DKIM、旧数据库和加密密钥的其他使用者。保留 `OUTREACH_RATE_LIMIT_SECRET` 和可选的 `OUTREACH_SITE_ORIGIN`。不要批量删除 Supabase 集成管理的变量。

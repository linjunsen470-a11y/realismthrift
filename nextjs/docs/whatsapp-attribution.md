# WhatsApp 询盘编号

客户点击官网销售号码后，页面会在原有询价文字后追加一行可删除的 Ref。每次点击使用独立编号。编号开头 GAD 表示有 Google 广告标记，META 表示有 Meta 来源标记（含自然分享），WEB 表示其他或未知来源。来源参数可被更改，不能当作身份凭证。

## 上线顺序

1. 在官网对应的 Supabase 项目执行 [建表迁移](../supabase/migrations/202612200001_whatsapp_clicks.sql)。只新增 public.whatsapp_clicks，不更改 inquiries、邮件任务或广告目标。沿用官网服务端的 SUPABASE_URL 和 SUPABASE_SECRET_KEY。浏览器没有查表权限。
2. 发布 Next.js 应用。沿用现有生产环境和统计开关。地区默认允许或访客明确允许后才加编号。区域检查尚未返回、被阻断、拒绝统计或预览环境下，原始链接仍可用。未建表或网络中断时可能有编号但没有记录。写入失败可在服务端日志查找 WhatsApp click storage unavailable。
3. 使用现有自动测试检查按钮和草稿。上线后通过真实询盘核对，不在生产环境发送模拟线索。开发者工具中 /api/whatsapp-click 的 HEAD 仅判断地区默认设置，POST 返回 204 表示写入成功或编号重复。客户端不会等待写入完成。
4. 按企业数据保留规则定期清理过期行。暂停功能可回退此提交，回退不删历史记录。

## 客服反查

在收到客户主动发送的消息后，复制完整编号，在 Supabase 表格编辑器筛选 reference 等于该编号。也可在 SQL Editor 执行下列查询，将示例替换为实际编号。

```sql
select reference, clicked_at, source, landing_path, page_path, placement,
       utm_campaign, utm_id, gad_campaignid, utm_term, utm_content
from public.whatsapp_clicks
where reference = 'GAD-23456789ABCD';
```

时间为数据库接收时间。记录本次页面加载及其站内单页导航，遇到新标记整组替换，刷新或跨设备后可能失去初始来源。营销字段仅保存合法且实际提供的值。Google 自动标记不会直接提供关键词。若需在表中看到广告系列 ID 和匹配关键词，可在保留原参数的前提下另行评估 Google Ads 最终到达网址后缀 `utm_source=google&utm_medium=cpc&utm_id={campaignid}&utm_term={keyword}`。不要填入客户资料。此次代码更新不更改投放设置。

点击记录不证明消息已发出。客户可能删除编号、取消发送或重复点击。记录不含聊天正文及客户联系方式。保留 GA4 whatsapp_click 和 Meta Contact 的原有口径，不触发表单成功事件。没有自动读取聊天或上传转化。

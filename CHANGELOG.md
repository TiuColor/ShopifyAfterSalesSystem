# 更新日志 (Changelog)

本文件记录了系统的所有重要版本更新。格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.0.0/)。

## [v3.4] - 2026-11-07
### 修复
- 提交后跳回地址由 activate-warranty-2 改为顾客页面 active-warranty。

## [v3.3] - 2026-11-07
### 新增
- Shopify 质保接口支持主题自写 HTML 表单的普通表单提交，扁平命名字段直接映射，提交后 302 跳回质保页面显示成功状态。
### 兼容
- 保留旧 JSON 格式接收方式。

## [v3.2] - 2026-11-05
### 新增
- 增加 Shopify 提交数据的正则表达式强制提取兜底机制，防止因前端组件变更导致发信失败。
### 修复
- 修复因 Shopify CSP 安全策略导致的前端拦截发信失败问题。

## [v3.0] - 2026-11-05
### 新增
- 在 Shopify 拦截接口中增加自动触发发信逻辑（支持双通道发信）。

## [v2.9] - 2026-11-05
### 新增
- 质保接口新增 `product_model`（产品型号）字段存储与飞书推送。

## [v2.5] - 2026-11-05
### 优化
- 后台管理界面的“邮件服务”合并为二级菜单（邮箱配置、邮件模板）。

## [v2.0] - 2026-11-04
### 新增
- 后台界面重构为 ERP 风格（左侧导航栏）。
- 支持在后台动态增删飞书数据映射字段。

## [v1.0] - 2026-11-03
### 新增
- 系统初始版本上线，完成双域名部署（API + H5）、SSL 证书配置。

## [v2.7] - 2026-11-07
### Added
- 管理中心登录页；默认账号 color（全权限）、admin（授权一级菜单）
- 「维保信息配置」一级菜单 + 三个二级菜单（原下拉类 B），每项含「显示内容」「提交简写」两列
- 「权限控制」页：可增删管理人员并勾选一级菜单权限
- server.js v3.3：登录鉴权、admin_users、维保分字段保存；公开只读 form-options 接口保留

### Changed
- 「表单下拉」更名为「维保信息配置」并改为三级菜单结构

## [v3.6] - 2026-11-09

### 新增
- `POST /api/contact-submit`（`contact-submit.js`）
- SQLite：`contact_tickets`、`contact_ticket_seq`；工单号 = 北京 `YYYYMMDD` + 3 位日序
- `FEISHU_CONTACT_WEBHOOK_URL` → 独立飞书 Contact 表
- 邮件模板 key=`contact`；提交成功 SMTP 发客户确认信
- 主题备档 `docs/theme/contact-form.liquid` v0.2

### 变更
- `/api/get-mail-template`、`/api/save-mail-template` 支持 `key`
- 管理后台：邮件服务 → 邮箱配置 / 邮件模板；邮件模板下三级「激活质保 / 工单」

### 移除
- Contact 不再走 Shopify `{% form 'contact' %}` 商家收件箱双写
- Contact 不再写入质保飞书表

### 兼容
- 质保接口与 `FEISHU_WEBHOOK_URL` 不变

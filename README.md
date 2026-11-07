# 冰爽大师独立站后台系统

## 技术架构
* **后端**：Node.js + Express + SQLite
* **前端**：Vite + React + TailwindCSS
* **部署**：Nginx + PM2

## 核心功能
1. 接收 Shopify 官方插件与自研 H5 双通道的质保数据。
2. 自动通过阿里云企业邮箱向用户发送质保确认邮件。
3. 后台集成 ERP 风格的面板，支持动态配置 H5 跳转链接、飞书字段映射与邮件模板。
4. 数据自动同步至飞书多维表格，并携带来源标签。

## 目录结构
* `server.js`：后端主程序与 API 接口
* `public/`：后台管理界面静态文件
* `nginx-api.conf`：API 域名 Nginx 配置备份
* `nginx-h5.conf`：H5 域名 Nginx 配置备份

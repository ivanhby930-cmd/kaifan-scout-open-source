# Kaifan Scout（开饭成功）

一套原生微信小程序源码，用于餐饮开店资料采集、分类整理、经营测算与本地导出。本仓库是 2026-08-26 的开源归档，不包含真实 AppID、云环境 ID、密钥、生产数据或个人身份值。

## 本地运行

1. 安装 Node.js 24 或更高版本并运行 `npm install`。
2. 复制 `miniprogram/env.example.js` 为 `miniprogram/env.private.js`，按需填写自己的云环境配置。
3. 使用微信开发者工具导入仓库根目录，并把 `project.config.json` 中的 `appid` 替换为自己的 AppID。

默认配置使用本地演示模式，云能力关闭。正式使用前请关闭演示模式，并自行配置、审计和部署 `cloudfunctions/`。

## 验证

```bash
npm test
npm run security:secrets
```

## 安全边界

- 不要提交 `miniprogram/env.private.js` 或 `project.private.config.json`。
- 云函数使用环境变量读取第三方服务密钥，前端不保存密钥。
- 示例数据仅用于本地开发，不应进入正式上传包或生产数据库。

## 许可证

[MIT](LICENSE)

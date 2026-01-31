# 微信公众号发布器 (Claude Code Skill)

一个 Claude Code 技能，让你通过简单的命令将 Markdown 文章发布到微信公众号草稿箱。

## 特性

- 自动将 Markdown 转换为微信支持的 HTML 格式
- 自动上传本地/远程图片到微信素材库
- 自动使用文章第一张图片作为封面（可指定其他图片）
- 代码高亮、引用块等样式美化
- 首次运行自动安装依赖，无需手动 npm install

## 安装

### 1. 复制文件

将整个 `wechat-publisher` 文件夹复制到你项目的 `.claude/skills/` 目录：

```bash
cp -r wechat-publisher /你的项目/.claude/skills/
```

### 2. 配置公众号

```bash
cd /你的项目/.claude/skills/wechat-publisher
cp config.example.json config.json
```

编辑 `config.json`，填入你的公众号信息：

```json
{
  "appId": "wx1234567890",
  "appSecret": "your-app-secret"
}
```

### 3. 添加 IP 白名单

1. 查看当前 IP：`curl ifconfig.me`
2. 登录 [微信公众平台](https://mp.weixin.qq.com/)
3. 进入 **开发 → 基本配置 → IP白名单**
4. 添加你的 IP 地址

## 使用方法

在 Claude Code 中使用 `/wechat-publisher` 命令：

```
/wechat-publisher pages/blog/my-article.md
```

带封面图片：

```
/wechat-publisher pages/blog/my-article.md cover.png
```

或者直接告诉 Claude：

```
发布 pages/blog/my-article.md 到公众号
```

## 目录结构

```
.claude/skills/wechat-publisher/
├── skill.md              # Claude Code 技能说明
├── config.json           # 你的公众号配置（需自行创建）
├── config.example.json   # 配置模板
└── scripts/
    └── publish-draft.js  # 发布脚本
```

## 获取 AppID 和 AppSecret

1. 登录 [微信公众平台](https://mp.weixin.qq.com/)
2. 进入 **开发 → 基本配置**
3. 复制 AppID
4. 点击重置 AppSecret 并复制（只显示一次）

## 公众号要求

- 需要**已认证**的订阅号或服务号
- 未认证的公众号没有草稿接口权限

## 常见问题

### Q: 提示 IP 不在白名单？

运行 `curl ifconfig.me` 获取当前 IP，添加到公众号 IP 白名单。

### Q: 提示没有接口权限？

检查公众号是否已认证。个人订阅号（未认证）无法使用此功能。

### Q: 图片上传失败？

- 检查图片格式（支持 jpg/png/gif）
- 单张图片不超过 10MB
- 确保图片路径正确

## License

MIT

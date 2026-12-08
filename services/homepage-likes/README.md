# 主页共享点赞服务

一个主页按钮，所有访客共享同一个点赞总数。支持匿名点赞、取消点赞和刷新后恢复状态。网页继续部署在 GitHub Pages，计数存储于 Cloudflare D1。浏览器只保存随机访客 ID；数据库保存它的 SHA-256，不保存姓名、邮箱或 IP。

## 当前状态

Cloudflare D1 数据库与 Worker 已创建，接口为 https://weiyi-homepage-likes.weiyi-homepage-likes.workers.dev/api/likes 。主页组件通过 `_config.yml` 的 endpoint 配置接入；清空该配置可隐藏按钮。

## 一次性上线

需要你创建 Cloudflare 账号并完成浏览器登录，无需购买域名、迁移主页或提供密码给助手。所选服务的实际免费额度及可用性以账号后台为准。

在本目录执行（需要 Node.js 22+）：

```sh
npm ci
npx wrangler login
npx wrangler d1 create homepage-likes
```

把上一条返回的数据库 ID 填入 `wrangler.toml` 的 `database_id`，然后执行：

```sh
npm run db:remote
npm run deploy
```

Wrangler 返回形如 `https://weiyi-homepage-likes.YOUR-SUBDOMAIN.workers.dev` 的真实地址。不要使用占位地址。

在仓库根目录 `_config.yml` 配置：

```yaml
homepage_likes:
  endpoint: "https://你的真实Worker地址/api/likes"
```

检查 API：

```sh
curl https://你的真实Worker地址/api/likes
# 首次部署应返回 {"count":0,"liked":false}
```

然后将本分支改动发布到主页仓库。首次在桌面、手机或另一浏览器访问，会看到同一个共享总数；一个浏览器点赞后刷新应仍为已点赞。两个浏览器可各投一票；取消其中一票后总数应减少一。

## 文件位置

- `_pages/about.md`：个人简介下方放置一个组件。
- `_includes/homepage-like.html`：无障碍按钮，含状态与真实计数。
- `assets/css/profile.css`：沿用深绿底色和浅绿强调色。
- `assets/js/homepage-like.js`：超时、错误重试、状态恢复和取消点赞。
- `src/worker.mjs`：GET 查询与 PUT 幂等状态设置。
- `migrations/0001_likes.sql`：浏览器唯一点赞记录。
- `wrangler.toml`：D1、来源限制和写入限流配置。

服务目录已从 Jekyll 发布输出排除。

## 行为与边界

PUT 提交的是目标状态 liked=true/false，不是“计数加一”。相同请求重复送达也不会多记一票。数据库主键防止相同匿名标识产生重复记录，取消操作可以安全重试。请求失败时页面不会伪造计数；写入超时后先重新查询，避免不确定结果造成错误反向操作。

身份以浏览器为单位，清除网站存储或使用另一设备可再次投票；这是轻量匿名支持按钮，不能声称严格一人一票。公共接口带 Cloudflare 写入速率限制（每个边缘位置、同 IP 约每分钟 20 次），减少普通重复请求；CORS 来源检查不是身份认证，无法彻底阻止脚本刷票。同一校园／办公网络可能共享限额。必要时可另加 Turnstile。

后端全局总数来自点赞记录数，不依赖 localStorage 作为计数源。GET 禁用缓存，活动标签页重新显示时刷新。访问者标识仅通过请求头／请求体传输，不放在 URL 中。

## 验证

```sh
npm test
npx wrangler deploy --dry-run --outdir /tmp/homepage-likes-dry-run
```

测试覆盖共享总数、重复请求、取消、输入验证、CORS、限流、数据库失败，以及浏览器的加载、点击、防连点、网络重试和存储不可用回退。SQLite 测试使用真实 SQL；它模拟 D1 调用接口，尚不能代替上线后的 D1 集成检查。

## 官方参考

- https://developers.cloudflare.com/d1/worker-api/d1-database/
- https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/
- https://developers.cloudflare.com/workers/wrangler/configuration/

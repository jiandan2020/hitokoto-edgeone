# 一言 API

一言 API 是一个中文随机语录服务，前端基于 Vue 3 与 Vite，接口由边缘函数提供。服务支持 12 个语录分类、长度区间筛选、两种抽取模式，以及 JSON、纯文本与 JavaScript 三种输出格式。

[接口契约](docs/api-contract.md) · [更新日志](CHANGELOG.md)

## 部署拓扑

生产环境采用双平台部署，同一份代码分别运行于腾讯云 EdgeOne 与 Cloudflare Pages，并通过 DNS 地域线路分流：

| 入口 | 线路 | 说明 |
| --- | --- | --- |
| 主域名 | 地域分流 | 中国大陆请求由 EdgeOne 响应，境外请求由 Cloudflare Pages 响应，同一域名直接提供服务，不发生跳转 |
| `cn.` 子域名 | 国内专线 | 固定指向 EdgeOne，供大陆网络及国内侧状态核查使用 |
| `global.` 子域名 | 海外专线 | 固定指向 Cloudflare Pages，供境外网络及海外侧状态核查使用 |

三个入口的接口路径与参数完全一致。两端部署自同一 `main` 分支，但发布时间、语料版本与 KV 缓存状态相互独立；核对线上版本时应分别查询两条专线的 `/status`，不应以会分流的主域名为唯一依据。本文档以仓库 `main` 分支 6.0.0 版本为准。

## 快速开始

```bash
# 随机返回一条 JSON 语录
curl 'https://<your-domain>/api'

# 指定分类与长度区间，返回纯文本
curl 'https://<your-domain>/api?c=i&min_length=10&max_length=20&encode=text'
```

主要参数如下，完整定义见[接口契约](docs/api-contract.md)：

- `c`：分类代码，取值 `a`–`l`；省略时不限分类。
- `mode`：抽取模式。`weighted`（默认）为全体候选等概率抽取；`category`（别名 `balanced`）为先等概率选择分类、再在分类内等概率抽取。
- `min_length` / `max_length`：长度区间，包含边界，按语料记录的 `length` 字段筛选。
- `encode`：输出格式，取值 `json`（默认）、`text`、`js`；`select` 与 `callback` 为兼容参数，细节见接口契约。

浏览器端建议使用 `fetch` 读取 JSON，并通过 `textContent` 渲染语录正文：

```html
<p id="quote">正在获取语录…</p>
<script>
  const quote = document.querySelector("#quote");
  fetch("https://<your-domain>/api")
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    })
    .then(({ hitokoto }) => { quote.textContent = hitokoto; })
    .catch(() => { quote.textContent = "语录暂不可用，请稍后再试。"; });
</script>
```

## 路由一览

| 路径 | 说明 |
| --- | --- |
| `/` | 语录演示页面 |
| `/docs` | 接口说明与在线调试 |
| `/stats` | 运行状况页面，展示 API 可用性、KV 缓存状态与请求往返时间 |
| `/api` | 随机语录接口，支持 `GET` 与 CORS 预检 `OPTIONS` |
| `/status` | 只读 JSON 状态探针，用于核对应用版本、语料版本与 KV 状态 |
| `/version.json` | 上游语料清单，`bundle_version` 为上游版本号 |
| `/LICENSE` | 许可证正文 |

6.0.0 起不再提供 `/stats-data`、`/stats-daily` 及访问量统计，`/stats` 运行状况页面予以保留。前端为单页应用，未匹配的页面路径由前端渲染“页面不存在”；页面返回 HTTP 200 不代表 API 可用，API 健康状态应以 `/api` 的实际响应为准。

## 部署说明

两端均以仓库根目录为构建根目录，生产分支为 `main`。建议使用 Node.js 22，与 CI 环境保持一致。

| 配置项 | 值 |
| --- | --- |
| 安装命令 | `npm ci` |
| 构建命令 | `npm run build` |
| 静态输出目录 | `dist` |
| EdgeOne 函数目录 | 仓库根目录 `edge-functions/` |
| Cloudflare Pages 函数目录 | 仓库根目录 `functions/`，复用同一份函数实现 |

部署时须确保平台正确识别对应的函数目录，仅上传 `dist/` 不构成完整的双端部署。构建过程会将同源语料、索引与许可证等静态文件复制至 `dist/`，并校验生成产物的一致性。

主域名需在两端分别绑定并配置有效 HTTPS 证书，地域线路的划分由权威 DNS 决定。`/api` 实施部署域名白名单校验，当前接受主域名、两条专线子域名及 `*.edgeone.cool`，Cloudflare 默认的 `*.pages.dev` 不在白名单内。自建域名部署时，须先更新 `api-core/handler.js` 中的白名单，再执行 `npm run generate` 重新生成产物并部署。验收时应分别通过两条专线核查 `/`、`/docs`、`/stats`、`/api` 与 `/status`，并从不同地区核查主入口的分流结果。

### KV 缓存与语料同步

- KV 为可选缓存层。两平台分别创建命名空间，生产绑定名均为 `hitokoto_kv`；EdgeOne 通过全局变量注入，Cloudflare Pages Functions 通过 `context.env` 读取。两个命名空间互不相通。
- 语录读取依次命中实例内缓存、KV 与同部署的静态语料。索引随函数打包，分类缓存按内容摘要分键。未绑定 KV 或 KV 请求失败时，只要静态语料可用，接口仍可正常提供服务。随机接口的 `Cache-Control: no-store` 仅约束 HTTP 缓存，不影响内部语料缓存。
- 语料同步工作流每日北京时间 03:17 检查上游更新，亦可手动触发。工作流对同一上游快照完成校验与产物再生成，仅在语料发生变化时推送 `main`；是否自动上线取决于两端的 Git 集成配置。
- 新语料推送后，工作流按国内、海外顺序分别等待两条专线的 `/status` 中 `sentenceVersion` 与目标一致，随后逐分类请求预热 KV。当前为顺序执行，国内步骤失败将使工作流提前退出，排障时可单独执行海外预热。不应从境外仅预热会分流的主域名。
- 双线发布与日常巡检应分别核查 `/api` 可用性，以及 `/status` 报告的应用版本、语料摘要与 KV 覆盖情况；KV 覆盖与 API 可用性为两个独立维度，应分开判断。

```bash
node scripts/warm-kv.mjs https://cn.<your-domain>
node scripts/warm-kv.mjs https://global.<your-domain>
```

## 本地开发

```bash
git clone https://github.com/jiandan2020/hitokoto-edgeone.git
cd hitokoto-edgeone
npm ci
npm run dev
```

`npm run dev` 仅启动 Vite 前端，不模拟生产边缘函数；接口调试可使用平台预览环境或本地代理。修改 `api-core/` 或 `sentences/` 后，须执行 `npm run generate` 并提交再生成的 `edge-functions/api.js` 与 `sentence-index.json`，同时运行 `npm run lint`、`npm test`、`npm run test:web` 与 `npm run build` 验证。发布 API 变更时，应同步维护包版本、锁文件与 `apiUpdatedAt`。

## 数据来源与许可证

语录数据来源于 [hitokoto-osc/sentences-bundle](https://github.com/hitokoto-osc/sentences-bundle)，语料相关权利以其上游声明为准。本项目代码采用 [AGPL-3.0](LICENSE) 许可证。

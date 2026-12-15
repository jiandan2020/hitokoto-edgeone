# 一言 API 接口契约

本文档定义一言 API 的公开接口行为，适用于主入口 [hitokoto.xzccs.top](https://hitokoto.xzccs.top/)（中国大陆由 EdgeOne 响应、境外由 Cloudflare Pages 响应，同一域名直接提供服务）、国内专线 [cn.hitokoto.xzccs.top](https://cn.hitokoto.xzccs.top/) 与海外专线 [global.hitokoto.xzccs.top](https://global.hitokoto.xzccs.top/)。三个入口共用同一接口契约；两端的部署版本与缓存状态相互独立，应分别核查。本文档以仓库 `main` 分支 6.0.0 版本为准，不保证所有节点均已上线该版本。在线调试页面使用当前站点的同源接口。

## 随机语录接口

### 请求

```http
GET /api
```

```bash
curl 'https://hitokoto.xzccs.top/api'
curl 'https://cn.hitokoto.xzccs.top/api?c=i&encode=text'
curl 'https://global.hitokoto.xzccs.top/api?mode=category&min_length=10&max_length=20'
```

`GET` 成功时返回 HTTP 200；`OPTIONS` 预检请求返回 HTTP 200 且无响应体；其他方法返回 HTTP 405，并携带 `Allow: GET, OPTIONS`。

### 查询参数

全部参数均为可选。参数重复出现时仅取第一个值，未知参数予以忽略。分类代码、模式与编码取值均区分大小写。

| 参数 | 取值与默认行为 |
| --- | --- |
| `c` | 分类代码，单个字符 `a`–`l`。省略或为空时不限分类；非空未知代码返回 HTTP 404。 |
| `mode` | 抽取模式，取值 `weighted`、`category`、`balanced`；省略或为空时默认为 `weighted`；其他取值返回 HTTP 400。 |
| `encode` | 输出格式，取值 `json`（默认）、`text`、`js`。未知非空取值仍返回普通 JSON，即使同时提供了合法 `callback` 亦不进行回调包裹。 |
| `min_length` | 最小长度，包含边界；省略时不设下限。 |
| `max_length` | 最大长度，包含边界；省略时不设上限。小于 `min_length` 时返回 HTTP 400。 |
| `select` | 仅在 `encode=js` 时生效并参与校验，支持单个 `#id`、`.class` 或标签名选择器，如 `select=%23quote`。省略或为空时默认为 `.hitokoto`；非空非法值返回 HTTP 400。 |
| `callback` | JavaScript 标识符或点分属性路径，如 `show`、`App.show`。省略或为空时不进行回调包裹；非空非法值返回 HTTP 400。 |

长度筛选以语料记录的 `length` 字段为准，不按客户端规则重新计数。长度参数必须为大于 0 的 JavaScript 安全整数且全部由数字构成；空值、含空格、`0`、负数、小数、十六进制及含非数字字符的取值均视为不合法。

分类代码定义如下：

| 代码 | 分类 | 代码 | 分类 | 代码 | 分类 |
| --- | --- | --- | --- | --- | --- |
| `a` | 动画 | `e` | 原创 | `i` | 诗词 |
| `b` | 漫画 | `f` | 网络 | `j` | 网易云 |
| `c` | 游戏 | `g` | 其他 | `k` | 哲学 |
| `d` | 文学 | `h` | 影视 | `l` | 抖机灵 |

`weighted` 模式在全部候选语录中等概率抽取，候选数量较多的分类被抽中的概率相应更高。`category` 与 `balanced` 为同一模式：先在有候选的分类中等概率选择分类，再在该分类内等概率抽取。指定单一分类时，两种模式的抽取概率相同。无符合条件的候选语录时返回 HTTP 404。

### 成功响应

| 请求形式 | Content-Type（均为 UTF-8） | 响应内容 |
| --- | --- | --- |
| 默认或 `encode=json` | `application/json` | 单条语录对象 |
| `encode=text` | `text/plain` | 语录正文 |
| `encode=js` | `application/javascript` | 立即执行脚本，将正文写入 `select` 匹配的第一个元素的 `innerText`；无匹配元素时不写入 |
| 已识别编码配合合法 `callback` | `application/javascript` | 以字符串为参数调用指定函数 |

JSON 成功响应包含且仅包含以下七个字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | number | 语录在语料中的唯一标识 |
| `hitokoto` | string | 语录正文 |
| `type` | string | 分类代码 |
| `from` | string | 来源作品或出处 |
| `from_who` | string 或 null | 作者或说话者，未知时为 `null` |
| `length` | number | 语料记录的正文长度 |
| `timestamp` | number | 响应生成时的 Unix 毫秒时间戳 |

```json
{"id":1,"hitokoto":"学而时习之","type":"d","from":"论语","from_who":null,"length":6,"timestamp":1797300000000}
```

回调参数为兼容旧版调用方而保留，语义如下：默认 JSON 或 `encode=json` 时传入的是 JSON 字符串而非对象，调用方需自行 `JSON.parse()`；`encode=text` 时传入语录正文；`encode=js` 时传入脚本字符串，该脚本不会预先执行。新接入的网页应用应优先使用普通 JSON 响应。

### 错误响应、响应头与域名校验

`/api` 的错误响应始终为 JSON 格式，不受 `encode` 与 `callback` 参数影响。错误对象包含 `code`、`message`、`timestamp` 三个字段，其中 `code` 与 HTTP 状态码一致。

| 状态码 | 含义 |
| --- | --- |
| 400 | 参数不合法，或最大长度小于最小长度 |
| 403 | 请求域名不在部署白名单内 |
| 404 | 分类代码未知，或无符合条件的语录 |
| 405 | 请求方法不受支持 |
| 500 | 服务内部错误，如静态语料不可用，或语料重读后仍与索引不一致 |

```json
{"code":400,"message":"min_length 必须是正整数","timestamp":1797300000000}
```

生产环境下 HTTP 500 响应不披露内部错误详情；仅当调试环境变量 `DEV_ENV=true` 时返回原始错误消息。除无响应体的预检请求外，随机语录的成功与错误响应均携带 `Cache-Control: no-store`。接口同时返回 `Access-Control-Allow-Origin: *`、`Access-Control-Allow-Methods: GET, OPTIONS`、`Access-Control-Allow-Headers: Content-Type`、`Access-Control-Max-Age: 86400`、`X-Content-Type-Options: nosniff` 与 `X-Source-Code`；跨域调用不应携带凭据。

域名校验适用于 HTTP 与 HTTPS 请求，接受 `hitokoto.xzccs.top`、`cn.hitokoto.xzccs.top`、`global.hitokoto.xzccs.top` 及 `*.edgeone.cool`；Cloudflare 默认的 `*.pages.dev` 不在白名单内。自建部署时须在 `api-core/handler.js` 中配置实际部署域名。

## 运行状态接口

### 请求

```http
GET /status
```

该接口为同站只读 JSON 探针，与 `/stats` 运行状况页面相互独立，且不写入 KV。`?format=json&probe=read` 参数仍可使用；省略参数时行为相同，`probe=write` 亦不会触发任何写入。其他方法返回 HTTP 405（携带 `Allow: GET`，正文为 `Method Not Allowed`），不采用 `/api` 的错误格式，亦不承诺相同的 CORS 响应头。

```bash
curl 'https://cn.hitokoto.xzccs.top/status'
curl 'https://global.hitokoto.xzccs.top/status'
```

### 响应字段

| 字段 | 含义 |
| --- | --- |
| `ok` | 是否已绑定 KV、识别到分类且每个分类均探测到非零缓存条数。该字段不是 API 可用性的判据，亦不要求索引存储于 KV。 |
| `timestamp` | 实际探测时刻的 Unix 毫秒时间戳 |
| `version` | 同部署 `package.json` 中的应用版本，无法读取时为 `null` |
| `sentenceVersion` | 同部署索引的语料内容摘要，无法读取时为 `null`；与 `/version.json` 中的上游 `bundle_version` 不是同一概念 |
| `error` | 索引不可用时为 `句子索引不可用`，否则为 `null` |
| `kv.bound` | 是否检测到 KV 绑定 |
| `kv.indexCached` | 是否存在匹配的旧式 KV 索引键。当前索引随函数打包，该字段为 `false` 可属正常 |
| `kv.categoriesCached` / `kv.categoriesTotal` | 探测到缓存的分类数与本次检查的分类总数；未绑定 KV 时均为 0 |
| `kv.sentencesCached` | 本次探测统计的缓存条数之和，不代表语料总数 |

探针在索引故障时仍可能返回 HTTP 200，调用方应结合 `error` 与各字段综合判断；API 健康状态应通过请求 `/api` 单独确认。成功探测结果在同一实例内复用 30 秒快照，并合并并发探测；失败快照不缓存。HTTP 响应始终携带 `Cache-Control: no-store`。分类计数优先采用与索引期望条数一致的计数键，否则回退为统计 KV 正文条目；该探测不构成正文完整性校验。国内与海外 KV 相互独立，冷启动、未预热或传播延迟均可能导致两端状态暂时不一致。6.0.0 已移除 `statsCached`、`dailyStatsCached` 字段及全部访问统计接口。

## 自建部署与缓存机制

EdgeOne 与 Cloudflare Pages 运行同一份接口实现。语料索引随函数打包；分类正文按需依次读取实例内缓存（有效期 1 小时，最多 12 个分类）、可选 KV 与同部署静态文件。正文及计数键按分类内容摘要分键，两端 KV 不共享。选中语录与索引不一致时，服务保留同一抽取位置，绕过前两层缓存重读静态文件，核对通过后回填缓存；重读仍不一致时返回 HTTP 500。条件允许时对静态文件原始字节进行 SHA-256 校验；运行时不支持 Web Crypto 时，退回结构校验与抽取结果校验。`waitUntil` 可用时缓存回填在后台执行，否则同步写入；KV 故障本身不应阻断静态语料回退。

接口行为变更时，应同步更新本文档及契约测试（`test/api-contract.test.mjs`）、API 测试（`test/api.test.mjs`）与状态测试（`test/status.test.mjs`）。构建产物一致性由 `npm run build` 检查。部署与同步流程见 [README](../README.md)；语料来源于 [sentences-bundle](https://github.com/hitokoto-osc/sentences-bundle)，代码采用 [AGPL-3.0](../LICENSE) 许可证。

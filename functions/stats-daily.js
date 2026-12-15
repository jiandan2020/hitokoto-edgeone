// Cloudflare Pages Functions 入口（境外镜像）：复用 EdgeOne 侧同一份实现，
// 两边行为一致；KV 绑定变量名同为 hitokoto_kv（Pages 控制台绑定）。
export { default as onRequest } from "../edge-functions/stats-daily.js";

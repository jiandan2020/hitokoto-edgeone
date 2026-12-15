// 固定域名的公开汇总数据；密钥只存在于服务端环境变量。
const host = "teo.tencentcloudapi.com";
const zone = "zone-3ry57u0agvak";
const domain = "hitokoto.xzccs.top";
// 接口请求口径（2026-12-15 起）：只数四个接口路径，国内 EdgeOne 与境外
// Cloudflare Functions 调用同口径相加；cn 专线域名一并纳入国内侧。
const edgeoneDomains = [domain, "cn.hitokoto.xzccs.top"];
const apiPaths = ["/api", "/status", "/stats-data", "/stats-daily"];
const cloudflareScript = "hitokoto-mirror";
const FETCH_TIMEOUT_MS = 10000;

// EdgeOne 运行时可能没有 AbortSignal.timeout（较新的静态方法），
// 用 AbortController + setTimeout 兜底；两者都没有时返回 undefined（不设超时）。
// 整个函数绝不抛错，最坏情况就是退回 4.9.8 之前的无超时行为。
function timeoutSignal(ms) {
    try {
        if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
            return AbortSignal.timeout(ms);
        }
        if (typeof AbortController === "function") {
            const controller = new AbortController();
            setTimeout(() => controller.abort(), ms);
            return controller.signal;
        }
    } catch {
        // 超时机制不可用时不设超时，请求照常发出。
    }
    return undefined;
}

// 结构化日志：每条日志一行 JSON（时间、级别、事件、上下文），便于在
// Makers 控制台按字段检索。本文件是独立边缘函数，不从 api-core 导入，
// 故在此处内联一份相同的记录函数。
function log(level, event, details = {}) {
    const record = { ts: new Date().toISOString(), level, event };
    for (const [key, value] of Object.entries(details)) {
        record[key] = value instanceof Error
            ? { name: value.name, message: value.message, stack: value.stack }
            : value;
    }
    const text = JSON.stringify(record);
    if (level === "error") {
        console.error(text);
    } else if (level === "warn") {
        console.warn(text);
    } else {
        console.log(text);
    }
}
const encoder = new TextEncoder();
let cached;
let pending;

// 统计缓存也放 KV 跨实例共享：L1 实例内缓存 → L2 KV → 腾讯云 API。
// KV 键 stats_data_cache，值里带 expires，过期即重新查询；KV 未绑定或
// 读写失败时退回原有实例内缓存逻辑。绑定变量名与 /api 共用 hitokoto_kv。
const STATS_KV_KEY = "stats_data_cache";
// 上游失败时允许返回过期不久的缓存，避免短暂抖动直接 503。
const STALE_GRACE_MS = 60 * 60 * 1000;
// SWR 陈旧窗口：缓存过期 30 分钟内，立即返回旧数据并后台刷新；
// 过期更久则同步加载。统计缓存新鲜期 10 分钟。
const STATS_TTL_MS = 10 * 60 * 1000;
const SWR_STALE_MS = 30 * 60 * 1000;
function resolveStatsKv(env) {
    const fromGlobal = globalThis.hitokoto_kv;
    if (fromGlobal && typeof fromGlobal.get === "function") {return fromGlobal;}
    const fromEnv = env && env.hitokoto_kv;
    if (fromEnv && typeof fromEnv.get === "function") {return fromEnv;}
    return null;
}
async function readStatsKv(kv) {
    try {
        const raw = await kv.get(STATS_KV_KEY);
        if (raw && typeof raw === "object") {return raw;}
        if (typeof raw !== "string" || !raw) {return null;}
        return JSON.parse(raw);
    } catch {
        return null;
    }
}
async function writeStatsKv(kv, entry) {
    try {
        await kv.put(STATS_KV_KEY, JSON.stringify(entry));
    } catch (error) {
        log("error", "stats_kv_write_failed", { error });
    }
}

function jsonResponse(data) {
    return new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json; charset=UTF-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

// 返回过期不久的缓存（实例内或 KV），过期太久或没有则返回 null。
async function readStaleStats(env) {
    if (cached && cached.data && Number.isFinite(cached.expires) && cached.expires > Date.now() - STALE_GRACE_MS) {
        return cached.data;
    }
    const kv = resolveStatsKv(env);
    if (kv) {
        const fromKv = await readStatsKv(kv);
        if (fromKv && fromKv.data && Number.isFinite(fromKv.expires) && fromKv.expires > Date.now() - STALE_GRACE_MS) {
            return fromKv.data;
        }
    }
    return null;
}

// 从腾讯云加载并更新 L1 + KV；失败返回 null（只记日志，不抛），
// 供 SWR 后台刷新和同步加载共用。
async function refreshStats(env) {
    try {
        const data = await load(env);
        cached = { data, expires: Date.now() + STATS_TTL_MS };
        const kv = resolveStatsKv(env);
        if (kv) { await writeStatsKv(kv, cached); }
        return data;
    } catch (error) {
        log("warn", "stats_refresh_failed", { error });
        return null;
    }
}

// 把刷新放到响应之后跑（context.waitUntil 已验证支持）。
// 已有刷新在跑时不重复触发；waitUntil 不可用时返回 false，
// 调用方回落到同步加载，保证不出错。
function scheduleRefresh(context, env) {
    if (pending) { return true; }
    if (typeof context.waitUntil !== "function") { return false; }
    pending = refreshStats(env).finally(() => { pending = undefined; });
    context.waitUntil(pending);
    return true;
}

function hex(bytes) {
    return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}
async function hash(value) {
    return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}
async function hmac(key, value) {
    const cryptoKey = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(value)));
}
async function query(secretId, secretKey, start, end, kind) {
    const timestamp = Math.floor(Date.now() / 1000);
    const date = new Date(timestamp * 1000).toISOString().slice(0, 10);
    const filters = [
        { Key: "domain", Operator: "equals", Value: edgeoneDomains },
        { Key: "url", Operator: "equals", Value: apiPaths },
    ];
    if (kind === "errors") {filters.push({ Key: "statusCode", Operator: "equals", Value: ["5xx"] });}
    const body = JSON.stringify({ ZoneIds: [zone], StartTime: start, EndTime: end, Interval: "hour", MetricNames: kind === "total" ? ["l7Flow_request", "l7Flow_outFlux"] : ["l7Flow_request"], Filters: filters });
    const contentType = "application/json; charset=utf-8";
    const headers = `content-type:${contentType}\nhost:${host}\n`;
    const signedHeaders = "content-type;host";
    const request = `POST\n/\n\n${headers}\n${signedHeaders}\n${await hash(body)}`;
    const scope = `${date}/teo/tc3_request`;
    const stringToSign = `TC3-HMAC-SHA256\n${timestamp}\n${scope}\n${await hash(request)}`;
    const dateKey = await hmac(encoder.encode(`TC3${secretKey}`), date);
    const serviceKey = await hmac(dateKey, "teo");
    const signingKey = await hmac(serviceKey, "tc3_request");
    const signature = hex(await hmac(signingKey, stringToSign));
    const response = await fetch(`https://${host}`, {
        method: "POST",
        headers: {
            "Content-Type": contentType,
            "Authorization": `TC3-HMAC-SHA256 Credential=${secretId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
            "X-TC-Action": "DescribeTimingL7AnalysisData",
            "X-TC-Version": "2022-09-01",
            "X-TC-Timestamp": String(timestamp),
        },
        body,
        signal: timeoutSignal(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {throw new Error("统计服务请求失败");}
    const result = (await response.json()).Response;
    if (!result || result.Error || !Array.isArray(result.Data)) {throw new Error("统计服务返回错误");}
    const metrics = {};
    let requestDetail = null;
    for (const row of result.Data) {
        for (const item of row.TypeValue || []) {
            if (!Number.isFinite(item.Sum) || item.Sum < 0 || metrics[item.MetricName] !== undefined) {throw new Error("统计数据格式错误");}
            metrics[item.MetricName] = item.Sum;
            if (item.MetricName === "l7Flow_request") {requestDetail = item.Detail;}
        }
    }
    return { metrics, requestDetail };
}
// Cloudflare 侧接口请求：Pages Functions 调用数据集（全部 Functions 调用，
// 与 EdgeOne 侧四接口路径同口径）。未配置 CF_ACCOUNT_ID/CF_API_TOKEN 时返回
// null，统计退回仅国内侧；查询失败由调用方容错。
async function queryCloudflare(env, start, end) {
    if (!env?.CF_ACCOUNT_ID || !env?.CF_API_TOKEN) {return null;}
    const queryText = `query($accountTag: string!, $start: Time!, $end: Time!, $scriptName: string!) {
        viewer { accounts(filter: { accountTag: $accountTag }) {
            pagesFunctionsInvocationsAdaptiveGroups(
                filter: { datetime_geq: $start, datetime_lt: $end, scriptName: $scriptName }
                limit: 10000
                orderBy: [datetimeHour_ASC]
            ) {
                dimensions { datetimeHour }
                sum { requests errors responseBodySize }
            }
        } }
    }`;
    const response = await fetch("https://api.cloudflare.com/client/v4/graphql", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${env.CF_API_TOKEN}` },
        body: JSON.stringify({ query: queryText, variables: { accountTag: env.CF_ACCOUNT_ID, start: start.toISOString(), end: end.toISOString(), scriptName: cloudflareScript } }),
        signal: timeoutSignal(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {throw new Error("Cloudflare 统计请求失败");}
    const result = await response.json();
    const rows = result?.data?.viewer?.accounts?.[0]?.pagesFunctionsInvocationsAdaptiveGroups;
    if (!Array.isArray(rows) || (Array.isArray(result.errors) && result.errors.length)) {throw new Error("Cloudflare 统计返回错误");}
    let requests = 0;
    let errors = 0;
    let bytes = 0;
    const hourly = new Map();
    for (const row of rows) {
        const time = Date.parse(row?.dimensions?.datetimeHour);
        const sum = row?.sum;
        if (!Number.isFinite(time) || time % 3600000 !== 0 || !sum
            || !Number.isSafeInteger(sum.requests) || sum.requests < 0
            || !Number.isSafeInteger(sum.errors) || sum.errors < 0
            || !Number.isSafeInteger(sum.responseBodySize) || sum.responseBodySize < 0) {
            throw new Error("Cloudflare 统计数据格式错误");
        }
        requests += sum.requests;
        errors += sum.errors;
        bytes += sum.responseBodySize;
        hourly.set(time, (hourly.get(time) ?? 0) + sum.requests);
    }
    return { requests, errors, bytes, hourly };
}

async function load(env) {
    if (!env?.TENCENT_SECRET_ID || !env?.TENCENT_SECRET_KEY) {throw new Error("统计服务未配置");}
    // 保守取整到上一个完整小时，并预留 10 分钟的数据延迟。
    const end = new Date(Math.floor((Date.now() - 10 * 60 * 1000) / 3600000) * 3600000);
    const start = new Date(end.getTime() - 24 * 3600000);
    const startTime = start.toISOString().replace(".000Z", "Z");
    const endTime = end.toISOString().replace(".000Z", "Z");
    // 国内侧总请求是必需输入，失败即整体失败；5xx 与境外侧各自独立容错，
    // 单项失败只让该指标降级，不拖垮整份统计。
    const [total, errors, cloudflare] = await Promise.all([
        query(env.TENCENT_SECRET_ID, env.TENCENT_SECRET_KEY, startTime, endTime, "total"),
        query(env.TENCENT_SECRET_ID, env.TENCENT_SECRET_KEY, startTime, endTime, "errors").catch((error) => {
            log("warn", "stats_errors_query_failed", { error });
            return null;
        }),
        queryCloudflare(env, start, end).catch((error) => {
            log("warn", "stats_cloudflare_query_failed", { error });
            return null;
        }),
    ]);
    const edgeoneRequests = total.metrics.l7Flow_request;
    const edgeoneBytes = total.metrics.l7Flow_outFlux;
    if (!Number.isFinite(edgeoneRequests) || !Number.isFinite(edgeoneBytes)) {throw new Error("统计数据不完整");}
    const requests = edgeoneRequests + (cloudflare?.requests ?? 0);
    const bytes = edgeoneBytes + (cloudflare?.bytes ?? 0);
    const edgeoneErrors = errors?.metrics.l7Flow_request ?? null;
    const errorCount = edgeoneErrors === null ? null : edgeoneErrors + (cloudflare?.errors ?? 0);
    if (errorCount !== null && errorCount > requests) {throw new Error("统计数据不一致");}
    const buckets = new Map();
    if (Array.isArray(total.requestDetail)) {
        for (const item of total.requestDetail) {
            const time = item?.Timestamp * 1000;
            if (!Number.isInteger(item?.Timestamp) || time < start.getTime() || time >= end.getTime() || time % 3600000 !== 0) {continue;}
            const valid = Number.isSafeInteger(item.Value) && item.Value >= 0;
            buckets.set(time, buckets.has(time) ? null : (valid ? item.Value : null));
        }
    }
    const hourly = Array.from({ length: 24 }, (_, index) => {
        const time = start.getTime() + index * 3600000;
        const edgeoneHour = buckets.get(time) ?? null;
        return { time: new Date(time).toISOString(), requests: edgeoneHour === null ? null : edgeoneHour + (cloudflare?.hourly.get(time) ?? 0) };
    });
    return { domain, start: start.toISOString(), end: end.toISOString(), fetchedAt: new Date().toISOString(), requests, bytes, errorCount, errorRate: errorCount !== null && requests > 0 ? errorCount / requests : null, edgeoneRequests, cloudflareRequests: cloudflare?.requests ?? null, hourly };
}
export { query, queryCloudflare, load };
export default async function onRequest(context) {
    const { request, env } = context;
    if (request.method !== "GET") {return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET" } });}
    try {
        const now = Date.now();
        // L1：新鲜直接返回；过期不久（SWR 窗口内）立即返回旧数据并后台刷新。
        if (cached && cached.data && Number.isFinite(cached.expires)) {
            if (cached.expires > now) {
                return jsonResponse(cached.data);
            }
            if (cached.expires > now - SWR_STALE_MS && scheduleRefresh(context, env)) {
                return jsonResponse(cached.data);
            }
        }
        // L2 KV：新鲜直接返回；过期不久同样 SWR。
        const kv = resolveStatsKv(env);
        if (kv) {
            const fromKv = await readStatsKv(kv);
            if (fromKv && fromKv.data && Number.isFinite(fromKv.expires)) {
                if (fromKv.expires > Date.now()) {
                    cached = fromKv;
                    return jsonResponse(fromKv.data);
                }
                if (fromKv.expires > Date.now() - SWR_STALE_MS && scheduleRefresh(context, env)) {
                    cached = fromKv;
                    return jsonResponse(fromKv.data);
                }
            }
        }
        // 没有可用缓存，或过期太久：同步加载（与后台刷新合并，不重复查）。
        if (!pending) {
            pending = refreshStats(env).finally(() => { pending = undefined; });
        }
        const data = await pending;
        if (!data) { throw new Error("统计服务请求失败"); }
        return jsonResponse(data);
    } catch (error) {
        const stale = await readStaleStats(env);
        if (stale) {
            log("warn", "stats_serving_stale", { error });
            return jsonResponse(stale);
        }
        return new Response(JSON.stringify({ error: "统计数据暂不可用" }), { status: 503, headers: { "Content-Type": "application/json; charset=UTF-8", "Cache-Control": "no-store" } });
    }
}

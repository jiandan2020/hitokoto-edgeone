// 运行状态探针：/status，只返回 JSON 数据，不渲染 HTML 页面。
// 可视化的运行状况见 /stats。公开接口，不含密钥。
// 检查 KV 到底生没生效，而不是只看请求成不成功：
//   1. KV 是否绑定（变量名 hitokoto_kv）；
//   2. 索引和 12 个分类是否已在 KV 里（按语料版本分键核对），以及统计缓存是否在 KV 里。
// 探针只读，不写 KV：?probe=read 与默认相同（只读）；?probe=write 已移除，
// 再传它也不会触发写入。?format=json 仍可加，但返回一直是 JSON。
// 注意：本函数与 /api 不共享实例内缓存，查到的是跨实例共享的 KV 真实状态。
// 探测结果在实例内缓存 30 秒：公开接口无缓存会被反复查询放大。
// 分类缓存计数优先读小计数键（sentences_分类_摘要_count，回填时
// 正文写成功后才写），不必把 12 个分类的完整语料读出来数条数；
// 计数键缺失或与索引期望条数对不上时回退读正文实测。含义上，
// categoriesCached 表示"该分类在当前摘要下已回填且条数与索引
// 一致"；正文回填后被外部破坏时探测看不出来，靠 /api 自愈修复。
// 缓存的是快照对象而非
// Response，响应头照旧 no-store，timestamp 保留实际探测时间；并发
// 查询合并成一轮探测。探测失败（静态索引不可用）不缓存，下次重试；
// KV 未预热是正常状态，可以缓存。快照按 KV 绑定对象区分，绑定变化
// 时不复用旧快照。
const STATS_KV_KEY = "stats_data_cache";
const DAILY_KV_KEY = "daily_stats_cache";
const FETCH_TIMEOUT_MS = 10000;
const SNAPSHOT_TTL_MS = 30000;
let snapshotCache = null;
let snapshotPending = null;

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

function resolveKv(env) {
    const fromGlobal = globalThis.hitokoto_kv;
    if (fromGlobal && typeof fromGlobal.get === "function") {return fromGlobal;}
    const fromEnv = env && env.hitokoto_kv;
    if (fromEnv && typeof fromEnv.get === "function") {return fromEnv;}
    return null;
}

async function kvGetJson(kv, key) {
    try {
        const raw = await kv.get(key);
        if (raw && typeof raw === "object") {return raw;}
        if (typeof raw !== "string" || !raw) {return null;}
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

async function fetchJson(url, cookie) {
    try {
        const result = await fetch(url, { headers: cookie ? { cookie } : {}, redirect: "manual", signal: timeoutSignal(FETCH_TIMEOUT_MS) });
        if (!result.ok) {return null;}
        return await result.json();
    } catch {
        return null;
    }
}

function jsonResponse(data) {
    return new Response(JSON.stringify(data), {
        headers: { "Content-Type": "application/json; charset=UTF-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
    });
}

export default async function onRequest(context) {
    const { request, env } = context;
    if (request.method !== "GET") {
        return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET" } });
    }
    const url = new URL(request.url);
    const cookie = (request.headers.get("cookie") || "").split(";").map(part => part.trim())
        .filter(part => /^(eo_token|eo_time)=/.test(part)).join("; ");
    const kv = resolveKv(env);

    if (snapshotCache && snapshotCache.kv === kv && snapshotCache.expires > Date.now()) {
        return jsonResponse(snapshotCache.data);
    }
    if (snapshotPending && snapshotPending.kv === kv) {
        return jsonResponse(await snapshotPending.promise);
    }
    const promise = probeStatus(url, cookie, kv);
    snapshotPending = { kv, promise };
    try {
        const data = await promise;
        // TTL 从探测完成时起算；探测失败不缓存，避免把故障状态钉住 30 秒。
        if (data.error === null) {
            snapshotCache = { kv, data, expires: Date.now() + SNAPSHOT_TTL_MS };
        }
        return jsonResponse(data);
    } finally {
        if (snapshotPending && snapshotPending.promise === promise) {
            snapshotPending = null;
        }
    }
}

async function probeStatus(url, cookie, kv) {
    const [packageData, indexData] = await Promise.all([
        fetchJson(new URL("/package.json", url.origin).toString(), cookie),
        fetchJson(new URL("/sentence-index.json", url.origin).toString(), cookie),
    ]);
    const version = typeof packageData?.version === "string" ? packageData.version : null;
    const sentenceVersion = typeof indexData?.version === "string" ? indexData.version : null;
    const index = indexData?.index && typeof indexData.index === "object" ? indexData.index : null;

    const result = {
        bound: kv !== null,
        indexCached: false,
        categoriesCached: 0,
        categoriesTotal: 0,
        sentencesCached: 0,
        statsCached: false,
        dailyStatsCached: false,
    };

    if (kv) {
        if (sentenceVersion && index) {
            const categories = Object.keys(index);
            result.categoriesTotal = categories.length;
            const stored = await kvGetJson(kv, `sentence_index_${sentenceVersion}`);
            result.indexCached = stored !== null && stored.version === sentenceVersion && stored.index && typeof stored.index === "object";
            const checks = await Promise.all(categories.map(async (category) => {
                // 句子 KV 键按内容摘要分键（与 /api 的回填一致），摘要缺失时退回版本键。
                const hash = indexData?.hashes && typeof indexData.hashes[category] === "string" ? indexData.hashes[category] : null;
                const key = hash ? `sentences_${category}_${hash}` : `sentences_${category}_${sentenceVersion}`;
                // 期望条数：索引里该分类各长度桶的位置数之和。
                const buckets = index[category] && typeof index[category] === "object" ? Object.values(index[category]) : [];
                const expected = buckets.reduce((sum, positions) => sum + (Array.isArray(positions) ? positions.length : 0), 0);
                const storedCount = await kvGetJson(kv, `${key}_count`);
                if (storedCount && Number.isSafeInteger(storedCount.count) && storedCount.count > 0 && storedCount.count === expected) {
                    return storedCount.count;
                }
                const records = await kvGetJson(kv, key);
                return Array.isArray(records) ? records.length : 0;
            }));
            result.categoriesCached = checks.filter(count => count > 0).length;
            result.sentencesCached = checks.reduce((sum, count) => sum + count, 0);
        }
        const stats = await kvGetJson(kv, STATS_KV_KEY);
        result.statsCached = stats !== null && stats.data !== undefined && Number.isFinite(stats.expires) && stats.expires > Date.now();
        const daily = await kvGetJson(kv, DAILY_KV_KEY);
        result.dailyStatsCached = daily !== null && daily.data !== undefined && daily.data.domain === "hitokoto.xzccs.top"
            && daily.data.days !== undefined && typeof daily.data.days === "object" && Number.isFinite(daily.expires) && daily.expires > Date.now();
    }

    // 索引自 4.9.5 起嵌在 api.js 里，不再写入 KV，ok 不再要求索引在 KV 中。
    const ok = result.bound
        && result.categoriesTotal > 0 && result.categoriesCached === result.categoriesTotal;
    const status = {
        ok,
        timestamp: Date.now(),
        version,
        sentenceVersion,
        error: index ? null : "句子索引不可用",
        kv: result,
    };
    return status;
}

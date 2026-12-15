// 按北京时间自然日采集完整小时数据；缺失小时不写入，后续运行继续补采。
import { readFile, writeFile } from "node:fs/promises";
import { createHash, createHmac } from "node:crypto";
import { pathToFileURL } from "node:url";

const zone = "zone-3ry57u0agvak";
const domain = "hitokoto.xzccs.top";
// 接口请求口径（2026-12-15 起）：国内 EdgeOne 四接口路径 + 境外 Cloudflare
// Functions 调用；历史日数据保持旧口径不重算。
const edgeoneDomains = [domain, "cn.hitokoto.xzccs.top"];
const apiPaths = ["/api", "/status", "/stats-data", "/stats-daily"];
const cloudflareScript = "hitokoto-mirror";
const startDate = "2026-11-15";
const dayMs = 86400000;
const path = "daily-stats.json";
const hash = value => createHash("sha256").update(value).digest("hex");
const hmac = (key, value) => createHmac("sha256", key).update(value).digest();
const instant = day => Date.parse(`${day}T00:00:00+08:00`);
const dayText = ms => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);

export async function fetchDay(day, secretId, secretKey, fetcher = fetch) {
    const start = instant(day);
    const end = start + dayMs;
    // 查询到次日零点，随后严格按 [start, end) 筛选小时桶。
    const body = JSON.stringify({ ZoneIds: [zone], StartTime: new Date(start).toISOString().replace(".000Z", "Z"), EndTime: new Date(end).toISOString().replace(".000Z", "Z"), Interval: "hour", MetricNames: ["l7Flow_request"], Filters: [{ Key: "domain", Operator: "equals", Value: edgeoneDomains }, { Key: "url", Operator: "equals", Value: apiPaths }] });
    const now = Math.floor(Date.now() / 1000);
    const date = new Date(now * 1000).toISOString().slice(0, 10);
    const host = "teo.tencentcloudapi.com";
    const contentType = "application/json; charset=utf-8";
    const headers = `content-type:${contentType}\nhost:${host}\n`;
    const canonical = `POST\n/\n\n${headers}\ncontent-type;host\n${hash(body)}`;
    const scope = `${date}/teo/tc3_request`;
    const stringToSign = `TC3-HMAC-SHA256\n${now}\n${scope}\n${hash(canonical)}`;
    const signingKey = hmac(hmac(hmac(`TC3${secretKey}`, date), "teo"), "tc3_request");
    const signature = hmac(signingKey, stringToSign).toString("hex");
    // 上游请求设 30 秒超时，网络异常时不等它长期挂起。
    const signal = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(30000) : undefined;
    const response = await fetcher(`https://${host}`, { method: "POST", headers: { "Content-Type": contentType, "Authorization": `TC3-HMAC-SHA256 Credential=${secretId}/${scope}, SignedHeaders=content-type;host, Signature=${signature}`, "X-TC-Action": "DescribeTimingL7AnalysisData", "X-TC-Version": "2022-09-01", "X-TC-Timestamp": String(now) }, body, signal });
    if (!response.ok) {throw new Error(`EdgeOne 返回 HTTP ${response.status}`);}
    const result = (await response.json()).Response;
    if (!result || result.Error || !Array.isArray(result.Data)) {throw new Error(`EdgeOne 查询失败: ${result?.Error?.Code || "响应格式错误"}`);}
    const metrics = result.Data.flatMap(row => row.TypeValue || []).filter(item => item.MetricName === "l7Flow_request");
    if (metrics.length !== 1 || !Array.isArray(metrics[0].Detail)) {throw new Error("请求数数据缺失");}
    const buckets = new Map();
    for (const { Timestamp, Value } of metrics[0].Detail) {
        const ms = Timestamp * 1000;
        if (ms < start || ms >= end) {continue;}
        if (!Number.isInteger(Timestamp) || ms % 3600000 !== 0 || !Number.isSafeInteger(Value) || Value < 0 || buckets.has(ms)) {throw new Error("小时数据格式错误");}
        buckets.set(ms, Value);
    }
    if (buckets.size !== 24) {throw new Error(`请求数小时数据不完整：${buckets.size}/24`);}
    return [...buckets.values()].reduce((sum, n) => sum + n, 0);
}

// 境外侧当日接口请求：Pages Functions 调用数据集按小时分组求和。
export async function fetchCloudflareDay(day, accountId, apiToken, fetcher = fetch) {
    const start = instant(day);
    const end = start + dayMs;
    const queryText = `query($accountTag: string!, $start: Time!, $end: Time!, $scriptName: string!) {
        viewer { accounts(filter: { accountTag: $accountTag }) {
            pagesFunctionsInvocationsAdaptiveGroups(
                filter: { datetime_geq: $start, datetime_lt: $end, scriptName: $scriptName }
                limit: 10000
                orderBy: [datetimeHour_ASC]
            ) { sum { requests } }
        } }
    }`;
    const response = await fetcher("https://api.cloudflare.com/client/v4/graphql", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiToken}` },
        body: JSON.stringify({ query: queryText, variables: { accountTag: accountId, start: new Date(start).toISOString(), end: new Date(end).toISOString(), scriptName: cloudflareScript } }),
        signal: typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(30000) : undefined,
    });
    if (!response.ok) {throw new Error(`Cloudflare 返回 HTTP ${response.status}`);}
    const result = await response.json();
    const rows = result?.data?.viewer?.accounts?.[0]?.pagesFunctionsInvocationsAdaptiveGroups;
    if (!Array.isArray(rows) || (Array.isArray(result.errors) && result.errors.length)) {throw new Error("Cloudflare 统计返回错误");}
    let total = 0;
    for (const row of rows) {
        const requests = row?.sum?.requests;
        if (!Number.isSafeInteger(requests) || requests < 0) {throw new Error("Cloudflare 统计数据格式错误");}
        total += requests;
    }
    return total;
}

export async function collect({ secretId, secretKey, cfAccountId, cfApiToken, now = Date.now(), fetcher = fetch, statsPath = path } = {}) {
    if (!secretId || !secretKey) {throw new Error("缺少腾讯云凭证");}
    const existing = JSON.parse(await readFile(statsPath, "utf8"));
    if (existing.startDate !== startDate || existing.domain !== domain || !existing.days || Array.isArray(existing.days) || typeof existing.days !== "object") {throw new Error("统计文件格式不兼容");}
    for (const [day, count] of Object.entries(existing.days)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || dayText(instant(day)) !== day || day < startDate || !Number.isSafeInteger(count) || count < 0) {throw new Error("统计文件包含无效记录");}
    }
    // 至少等待前一天结束后 1 小时，以规避常见统计延迟。
    const latest = dayText(now - 3600000 - dayMs);
    const minimum = dayText(now - 29 * dayMs);
    let failures = 0;
    let historicalGaps = 0;
    for (let day = startDate; day <= latest; day = dayText(instant(day) + dayMs)) {
        if (Object.hasOwn(existing.days, day)) {continue;}
        // 超出 29 天补采窗口的日期记为历史缺口，不计入失败：
        // 之后每天采集成功时工作流不再因此持续报失败。
        if (day < minimum) { historicalGaps++; continue; }
        try {
            // 配置了 Cloudflare 凭证时境外侧必须查到，查不到整天失败待补采，
            // 不写少算的数字；未配置则只记国内侧并在日志里说明。
            const edgeone = await fetchDay(day, secretId, secretKey, fetcher);
            const cloudflare = cfAccountId && cfApiToken ? await fetchCloudflareDay(day, cfAccountId, cfApiToken, fetcher) : 0;
            existing.days[day] = edgeone + cloudflare;
            console.log(`${day}: ${existing.days[day]} 次`);
        } catch (error) {
            failures++;
            console.error(`${day}: ${error.message}`);
        }
    }
    existing.days = Object.fromEntries(Object.entries(existing.days).sort(([a], [b]) => a.localeCompare(b)));
    await writeFile(statsPath, `${JSON.stringify(existing, null, 2)}\n`);
    if (historicalGaps) {console.warn(`有 ${historicalGaps} 天超出 29 天补采窗口，记为历史缺口，不影响本次采集结果。`);}
    if (failures) {console.error(`仍有 ${failures} 天缺失，请检查 Actions 日志。`);}
    return failures;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const failures = await collect({ secretId: process.env.TENCENT_SECRET_ID, secretKey: process.env.TENCENT_SECRET_KEY, cfAccountId: process.env.CF_ACCOUNT_ID, cfApiToken: process.env.CF_API_TOKEN });
        if (failures) {process.exitCode = 1;}
    } catch (error) { console.error(error.message); process.exitCode = 1; }
}

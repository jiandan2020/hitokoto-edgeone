// 运行状态探针单元测试：模拟同源静态文件和 KV。
// 运行：npm test
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import handler from "../edge-functions/status.js";

const root = new URL("..", import.meta.url);
const indexData = JSON.parse(readFileSync(new URL("../sentence-index.json", import.meta.url), "utf8"));
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const sentenceCount = Object.values(indexData.index).reduce(
    (total, byLength) => total + Object.values(byLength).reduce((sum, ids) => sum + ids.length, 0),
    0,
);

globalThis.fetch = async (input) => {
    const url = new URL(input);
    const body = readFileSync(new URL(`.${url.pathname}`, root));
    return new Response(body, { headers: { "Content-Type": "application/json" } });
};

function makeKv() {
    const store = new Map();
    return {
        store,
        async get(key) { return store.has(key) ? store.get(key) : null; },
        async put(key, value) { store.set(key, value); },
        async delete(key) { store.delete(key); },
    };
}

function req(path, method = "GET") {
    return handler({ request: new Request(`https://hitokoto.xzccs.top${path}`, { method }) });
}

function populateKv(kv) {
    kv.store.set(`sentence_index_${indexData.version}`, JSON.stringify(indexData));
    for (const category of Object.keys(indexData.index)) {
        const records = JSON.parse(readFileSync(new URL(`../sentences/${category}.json`, import.meta.url), "utf8"));
        kv.store.set(`sentences_${category}_${indexData.hashes[category]}`, JSON.stringify(records));
        kv.store.set(`sentences_${category}_${indexData.hashes[category]}_count`, JSON.stringify({ count: records.length }));
    }
    kv.store.set("stats_data_cache", JSON.stringify({ data: { requests: 1 }, expires: Date.now() + 600000 }));
    kv.store.set("daily_stats_cache", JSON.stringify({ data: { domain: "hitokoto.xzccs.top", startDate: "2026-11-15", days: { "2026-11-15": 10 } }, expires: Date.now() + 3600000 }));
}

test("KV unbound reports not bound and ok false", async () => {
    delete globalThis.hitokoto_kv;
    const res = await req("/status?format=json&probe=read");
    assert.equal(res.status, 200);
    assert.match(res.headers.get("Content-Type"), /application\/json/);
    const data = await res.json();
    assert.equal(data.kv.bound, false);
    assert.equal(data.ok, false);
    assert.equal(data.version, pkg.version);
});

test("status returns JSON even without format=json", async () => {
    delete globalThis.hitokoto_kv;
    const res = await req("/status?probe=read");
    assert.equal(res.status, 200);
    assert.match(res.headers.get("Content-Type"), /application\/json/);
    const data = await res.json();
    assert.equal(data.kv.bound, false);
    assert.equal(data.ok, false);
});

test("status without any params returns JSON, not HTML", async () => {
    delete globalThis.hitokoto_kv;
    const res = await req("/status");
    assert.equal(res.status, 200);
    assert.match(res.headers.get("Content-Type"), /application\/json/);
    const text = await res.text();
    assert.ok(!text.includes("<!doctype html>"), "status must not render an HTML page");
    assert.equal(JSON.parse(text).kv.bound, false);
});

test("probe=write no longer writes to KV: read-only, nothing cached yet", async () => {
    const kv = makeKv();
    globalThis.hitokoto_kv = kv;
    try {
        const res = await req("/status?format=json&probe=write");
        const data = await res.json();
        assert.equal(data.kv.bound, true);
        assert.equal(data.kv.indexCached, false);
        assert.equal(data.kv.categoriesCached, 0);
        assert.equal(data.kv.statsCached, false);
        assert.equal(data.kv.dailyStatsCached, false);
        assert.equal(data.ok, false);
        assert.equal("writeRead" in data.kv, false);
        assert.equal(kv.store.has("status_probe"), false);
    } finally {
        delete globalThis.hitokoto_kv;
    }
});

test("status fetches package.json and sentence-index.json in parallel, both with a timeout signal", async () => {
    const calls = [];
    const deferreds = [];
    const prevFetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
        calls.push(String(input));
        assert.ok(init.signal instanceof AbortSignal, "fetch must carry a timeout signal");
        const deferred = {};
        deferred.promise = new Promise((resolve) => { deferred.resolve = resolve; });
        deferreds.push(deferred);
        return deferred.promise;
    };
    try {
        const promise = req("/status?format=json&probe=read");
        await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));
        assert.equal(calls.length, 2, "both static fetches must start before either resolves");
        assert.ok(calls.some((u) => u.endsWith("/package.json")));
        assert.ok(calls.some((u) => u.endsWith("/sentence-index.json")));
        const pkgBody = readFileSync(new URL("../package.json", import.meta.url), "utf8");
        const idxBody = readFileSync(new URL("../sentence-index.json", import.meta.url), "utf8");
        deferreds.forEach((deferred, i) => {
            const body = calls[i].endsWith("/package.json") ? pkgBody : idxBody;
            deferred.resolve(new Response(body, { headers: { "Content-Type": "application/json" } }));
        });
        const res = await promise;
        assert.equal(res.status, 200);
        const data = await res.json();
        assert.equal(data.version, pkg.version);
        assert.equal(data.sentenceVersion, indexData.version);
    } finally {
        globalThis.fetch = prevFetch;
    }
});

test("status still works when AbortSignal.timeout is missing (EdgeOne fallback)", async () => {
    const originalTimeout = AbortSignal.timeout;
    AbortSignal.timeout = undefined;
    // 换一个新的 KV 对象绕开 30 秒快照缓存，确保真的走一轮探测。
    globalThis.hitokoto_kv = makeKv();
    try {
        const res = await req("/status?format=json&probe=read");
        assert.equal(res.status, 200);
        const data = await res.json();
        assert.equal(data.version, pkg.version);
        assert.equal(data.sentenceVersion, indexData.version);
    } finally {
        AbortSignal.timeout = originalTimeout;
        delete globalThis.hitokoto_kv;
    }
});

test(`KV bound and populated: ok true, 12 categories, ${sentenceCount} sentences`, async () => {
    const kv = makeKv();
    populateKv(kv);
    globalThis.hitokoto_kv = kv;
    try {
        const res = await req("/status?format=json&probe=read");
        const data = await res.json();
        assert.equal(data.ok, true);
        assert.equal(data.kv.indexCached, true);
        assert.equal(data.kv.categoriesCached, 12);
        assert.equal(data.kv.categoriesTotal, 12);
        assert.equal(data.kv.sentencesCached, sentenceCount);
        assert.equal(data.kv.statsCached, true);
        assert.equal(data.kv.dailyStatsCached, true);
    } finally {
        delete globalThis.hitokoto_kv;
    }
});

test("ok is true when the index is not in KV but all 12 categories are cached", async () => {
    // 回归测试：索引自 4.9.5 起嵌在 api.js 里，不再写入 KV，ok 不能
    // 再要求索引在 KV 中，否则每次同步新版本后 ok 永远是 false。
    const kv = makeKv();
    for (const category of Object.keys(indexData.index)) {
        const records = JSON.parse(readFileSync(new URL(`../sentences/${category}.json`, import.meta.url), "utf8"));
        kv.store.set(`sentences_${category}_${indexData.hashes[category]}`, JSON.stringify(records));
    }
    globalThis.hitokoto_kv = kv;
    try {
        const res = await req("/status?format=json&probe=read");
        const data = await res.json();
        assert.equal(data.kv.indexCached, false);
        assert.equal(data.kv.categoriesCached, 12);
        assert.equal(data.kv.categoriesTotal, 12);
        assert.equal(data.kv.sentencesCached, sentenceCount);
        assert.equal(data.ok, true);
    } finally {
        delete globalThis.hitokoto_kv;
    }
});

test("read-only probe does not write to KV", async () => {
    const kv = makeKv();
    globalThis.hitokoto_kv = kv;
    try {
        const res = await req("/status?format=json&probe=read");
        await res.json();
        assert.equal(kv.store.has("status_probe"), false);
    } finally {
        delete globalThis.hitokoto_kv;
    }
});

test("default probe (no probe param) is read-only", async () => {
    const kv = makeKv();
    populateKv(kv);
    globalThis.hitokoto_kv = kv;
    try {
        const res = await req("/status?format=json");
        const data = await res.json();
        assert.equal(data.ok, true);
        assert.equal(kv.store.has("status_probe"), false);
    } finally {
        delete globalThis.hitokoto_kv;
    }
});

test("unknown probe value is treated as read-only", async () => {
    const kv = makeKv();
    globalThis.hitokoto_kv = kv;
    try {
        const res = await req("/status?format=json&probe=foo");
        await res.json();
        assert.equal(kv.store.has("status_probe"), false);
    } finally {
        delete globalThis.hitokoto_kv;
    }
});

test("POST is rejected with 405", async () => {
    const res = await req("/status?format=json", "POST");
    assert.equal(res.status, 405);
    assert.equal(res.headers.get("Allow"), "GET");
});

// v5.1.1：30 秒实例内快照缓存，避免公开 /status 反复放大 KV 读取。
function makeCountingKv() {
    const kv = makeKv();
    kv.getCount = 0;
    const originalGet = kv.get.bind(kv);
    kv.get = async (key) => { kv.getCount += 1; return originalGet(key); };
    return kv;
}

test("snapshot cache: repeat request within 30s does not re-read KV", async () => {
    const kv = makeCountingKv();
    populateKv(kv);
    globalThis.hitokoto_kv = kv;
    try {
        const first = await req("/status?format=json&probe=read");
        assert.equal(first.headers.get("Cache-Control"), "no-store");
        const firstData = await first.json();
        const readsAfterFirst = kv.getCount;
        assert.ok(readsAfterFirst > 0);
        const second = await req("/status?format=json&probe=read");
        assert.equal(second.headers.get("Cache-Control"), "no-store");
        const secondData = await second.json();
        assert.equal(kv.getCount, readsAfterFirst, "cached snapshot must not touch KV again");
        assert.equal(secondData.timestamp, firstData.timestamp, "timestamp keeps the probe time");
        assert.equal(secondData.ok, true);
        assert.equal(secondData.kv.categoriesCached, 12);
    } finally {
        delete globalThis.hitokoto_kv;
    }
});

test("snapshot cache: concurrent requests merge into one probe", async () => {
    const kv = makeCountingKv();
    populateKv(kv);
    const originalGet = kv.get.bind(kv);
    kv.get = async (key) => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return originalGet(key);
    };
    globalThis.hitokoto_kv = kv;
    try {
        const responses = await Promise.all([
            req("/status?format=json&probe=read"),
            req("/status?format=json&probe=read"),
            req("/status?format=json&probe=read"),
        ]);
        const timestamps = [];
        for (const res of responses) {
            assert.equal(res.status, 200);
            timestamps.push((await res.json()).timestamp);
        }
        assert.ok(timestamps.every((ts) => ts === timestamps[0]));
        // 一轮探测的 KV 读取次数：索引 1 + 分类 12 + 统计 2。
        assert.equal(kv.getCount, 15, "concurrent requests must share one probe round");
    } finally {
        delete globalThis.hitokoto_kv;
    }
});

test("snapshot cache: expires after 30s and re-probes", async () => {
    const kv = makeCountingKv();
    populateKv(kv);
    globalThis.hitokoto_kv = kv;
    const originalNow = Date.now;
    try {
        const first = await (await req("/status?format=json&probe=read")).json();
        const readsAfterFirst = kv.getCount;
        Date.now = () => originalNow() + 31000;
        const second = await (await req("/status?format=json&probe=read")).json();
        assert.ok(kv.getCount > readsAfterFirst, "expired snapshot must re-probe");
        assert.ok(second.timestamp > first.timestamp);
    } finally {
        Date.now = originalNow;
        delete globalThis.hitokoto_kv;
    }
});

test("snapshot cache: failed probe is not cached and pending is cleared", async () => {
    const kv = makeCountingKv();
    populateKv(kv);
    globalThis.hitokoto_kv = kv;
    const prevFetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
        if (new URL(input).pathname === "/sentence-index.json") {
            return new Response("not found", { status: 404 });
        }
        return prevFetch(input, init);
    };
    try {
        const failed = await (await req("/status?format=json&probe=read")).json();
        assert.equal(failed.error, "句子索引不可用");
        assert.equal(failed.ok, false);
        // 静态文件恢复后立即重试应重新探测，而不是吃到缓存的失败结果。
        globalThis.fetch = prevFetch;
        const recovered = await (await req("/status?format=json&probe=read")).json();
        assert.equal(recovered.error, null);
        assert.equal(recovered.ok, true);
    } finally {
        globalThis.fetch = prevFetch;
        delete globalThis.hitokoto_kv;
    }
});

test("count keys: probe reads counts, not category bodies", async () => {
    const kv = makeKv();
    const readKeys = [];
    const originalGet = kv.get;
    kv.get = async (key) => { readKeys.push(key); return originalGet(key); };
    for (const category of Object.keys(indexData.index)) {
        const expected = Object.values(indexData.index[category]).reduce((sum, ids) => sum + ids.length, 0);
        kv.store.set(`sentences_${category}_${indexData.hashes[category]}_count`, JSON.stringify({ count: expected }));
    }
    globalThis.hitokoto_kv = kv;
    try {
        const data = await (await req("/status?format=json&probe=read")).json();
        assert.equal(data.ok, true);
        assert.equal(data.kv.categoriesCached, 12);
        assert.equal(data.kv.sentencesCached, sentenceCount);
        const bodyReads = readKeys.filter(key => key.startsWith("sentences_") && !key.endsWith("_count"));
        assert.deepEqual(bodyReads, []);
    } finally {
        delete globalThis.hitokoto_kv;
    }
});

test("count keys: mismatched count falls back to reading the body", async () => {
    const kv = makeKv();
    populateKv(kv);
    // 计数键写错（与索引期望对不上）时应回退读正文，数字仍实测正确。
    kv.store.set(`sentences_a_${indexData.hashes.a}_count`, JSON.stringify({ count: 1 }));
    globalThis.hitokoto_kv = kv;
    try {
        const data = await (await req("/status?format=json&probe=read")).json();
        assert.equal(data.ok, true);
        assert.equal(data.kv.categoriesCached, 12);
        assert.equal(data.kv.sentencesCached, sentenceCount);
    } finally {
        delete globalThis.hitokoto_kv;
    }
});

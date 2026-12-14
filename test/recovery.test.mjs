// KV 错版数据自愈测试（v5.1.1）：KV 里是结构完整但与索引对不上的
// 语料时，强制回源静态文件、核对通过后才回填 KV，不再持续 500。
// 独立成文件是因为实例内 L1 缓存跨测试保留，每个分类只用一次。
// 运行：npm test
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import handler from "../edge-functions/api.js";

const root = new URL("..", import.meta.url);
const indexData = JSON.parse(readFileSync(new URL("../sentence-index.json", import.meta.url), "utf8"));

const staticFetch = async (input) => {
    const url = new URL(input);
    const body = readFileSync(new URL(`.${url.pathname}`, root));
    return new Response(body, { headers: { "Content-Type": "application/json" } });
};
globalThis.fetch = staticFetch;

function req(path) {
    return handler({ request: new Request(`https://hitokoto.xzccs.top${path}`) });
}

function makeKv() {
    const store = new Map();
    return {
        store,
        async get(key) { return store.has(key) ? store.get(key) : null; },
        async put(key, value) { store.set(key, value); },
        async delete(key) { store.delete(key); },
    };
}

function categoryRecords(category) {
    return JSON.parse(readFileSync(new URL(`../sentences/${category}.json`, import.meta.url), "utf8"));
}

function kvKey(category) {
    return `sentences_${category}_${indexData.hashes[category]}`;
}

// 结构完整（字段齐全、type 一致）但 length 与索引对不上：
// 能通过 KV 的结构校验，却会在 handler 的选中核对处失败。
function mismatchedRecords(category) {
    return categoryRecords(category).map((record) => ({ ...record, length: record.length + 1000 }));
}

test("normal KV hit does not fetch the static corpus", async () => {
    const kv = makeKv();
    kv.store.set(kvKey("b"), JSON.stringify(categoryRecords("b")));
    globalThis.hitokoto_kv = kv;
    let staticFetches = 0;
    globalThis.fetch = async (input, init) => {
        if (new URL(input).pathname === "/sentences/b.json") { staticFetches += 1; }
        return staticFetch(input, init);
    };
    try {
        const res = await req("/api?c=b");
        assert.equal(res.status, 200);
        assert.equal((await res.json()).type, "b");
        assert.equal(staticFetches, 0, "KV hit must not read the static file");
    } finally {
        globalThis.fetch = staticFetch;
        delete globalThis.hitokoto_kv;
    }
});

test("structurally valid but index-mismatched KV data self-heals from static and repairs KV", async () => {
    const kv = makeKv();
    kv.store.set(kvKey("a"), JSON.stringify(mismatchedRecords("a")));
    globalThis.hitokoto_kv = kv;
    const originalRandom = Math.random;
    Math.random = () => 0;
    try {
        // Math.random 固定为 0 时选中 a 类第一个长度桶的第一句；
        // 自愈必须保留原选中索引，返回的正是这一句。
        const firstLength = Object.keys(indexData.index.a).sort((x, y) => Number(x) - Number(y))[0];
        const expected = categoryRecords("a")[indexData.index.a[firstLength][0]];
        const res = await req("/api?c=a");
        assert.equal(res.status, 200);
        const data = await res.json();
        assert.equal(data.id, expected.id, "recovery must keep the originally picked index");
        assert.equal(data.type, "a");
        // 核对通过后已回填 KV：存量恢复为真实语料。
        assert.deepEqual(JSON.parse(kv.store.get(kvKey("a"))), categoryRecords("a"));
    } finally {
        Math.random = originalRandom;
        delete globalThis.hitokoto_kv;
    }
});

test("corrupted static corpus returns 500 and does not backfill KV or cache", async () => {
    const kv = makeKv();
    const bad = JSON.stringify(mismatchedRecords("c"));
    kv.store.set(kvKey("c"), bad);
    globalThis.hitokoto_kv = kv;
    globalThis.fetch = async (input, init) => {
        if (new URL(input).pathname === "/sentences/c.json") {
            return new Response(bad, { headers: { "Content-Type": "application/json" } });
        }
        return staticFetch(input, init);
    };
    try {
        const res = await req("/api?c=c");
        assert.equal(res.status, 500);
        assert.equal(kv.store.get(kvKey("c")), bad, "failed recovery must not overwrite KV");
        // 静态文件恢复正常后应能自愈，证明失败时没有把坏数据写进 L1。
        globalThis.fetch = staticFetch;
        const retry = await req("/api?c=c");
        assert.equal(retry.status, 200);
        assert.equal((await retry.json()).type, "c");
        assert.deepEqual(JSON.parse(kv.store.get(kvKey("c"))), categoryRecords("c"));
    } finally {
        globalThis.fetch = staticFetch;
        delete globalThis.hitokoto_kv;
    }
});

test("concurrent recovery merges into a single static fetch", async () => {
    const kv = makeKv();
    kv.store.set(kvKey("d"), JSON.stringify(mismatchedRecords("d")));
    globalThis.hitokoto_kv = kv;
    let staticFetches = 0;
    globalThis.fetch = async (input, init) => {
        if (new URL(input).pathname === "/sentences/d.json") {
            staticFetches += 1;
            await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return staticFetch(input, init);
    };
    try {
        const responses = await Promise.all(Array.from({ length: 5 }, () => req("/api?c=d")));
        for (const res of responses) {
            assert.equal(res.status, 200);
            assert.equal((await res.json()).type, "d");
        }
        assert.equal(staticFetches, 1, "concurrent recoveries must share one static read");
    } finally {
        globalThis.fetch = staticFetch;
        delete globalThis.hitokoto_kv;
    }
});

test("KV backfill failure does not affect the recovered response", async () => {
    const kv = makeKv();
    kv.store.set(kvKey("e"), JSON.stringify(mismatchedRecords("e")));
    kv.put = async () => { throw new Error("kv unavailable"); };
    globalThis.hitokoto_kv = kv;
    try {
        const res = await req("/api?c=e");
        assert.equal(res.status, 200);
        assert.equal((await res.json()).type, "e");
    } finally {
        delete globalThis.hitokoto_kv;
    }
});

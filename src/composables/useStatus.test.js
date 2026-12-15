import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useStatus } from "./useStatus.js";

describe("useStatus", () => {
    let originalFetch;

    beforeEach(() => {
        originalFetch = globalThis.fetch;
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
        vi.restoreAllMocks();
    });

    function mockFetchByUrl(handlers) {
        globalThis.fetch = vi.fn().mockImplementation((url) => {
            for (const [prefix, data] of Object.entries(handlers)) {
                if (url.startsWith(prefix)) {
                    return Promise.resolve({ ok: true, json: async () => data });
                }
            }
            return Promise.resolve({ ok: false, status: 404 });
        });
    }

    it("loadStatus 解析 KV 卡片与健康状态", async () => {
        mockFetchByUrl({
            "/status": {
                ok: true,
                version: "5.0.0",
                sentenceVersion: "abc123",
                timestamp: 1794938934000,
                kv: { bound: true, indexCached: false, categoriesCached: 12, categoriesTotal: 12, sentencesCached: 11277  },
            },
        });
        const stats = useStatus();
        await stats.loadStatus();
        expect(stats.healthState.value).toBe("ok");
        expect(stats.healthTitle.value).toBe("一切正常，缓存已生效");
        expect(stats.healthVersion.value).toContain("5.0.0");
        expect(stats.kvCards.value).toHaveLength(2);
        expect(stats.kvCards.value[0].value).toBe("已绑定");
        expect(stats.kvCards.value[1].value).toBe("12 / 12 类");
        expect(stats.latencyMs.value).not.toBeNull();
    });

    it("loadStatus 失败时健康状态为未知", async () => {
        globalThis.fetch = vi.fn().mockResolvedValue({ ok: false, status: 503 });
        const stats = useStatus();
        await stats.loadStatus();
        expect(stats.statusError.value).toBe(true);
        expect(stats.healthState.value).toBe("unknown");
        expect(stats.healthTitle.value).toContain("暂不可用");
    });

    it("KV 未绑定但 API 正常：API 与 KV 分开显示", async () => {
        mockFetchByUrl({
            "/status": {
                ok: false,
                version: "5.0.2",
                sentenceVersion: "abc123",
                timestamp: 1794938934000,
                kv: { bound: false, indexCached: false, categoriesCached: 0, categoriesTotal: 12, sentencesCached: 0  },
            },
            "/api": { id: 1, hitokoto: "测试句子", type: "a", from: "测试", from_who: null, length: 4, timestamp: 1794938934000 },
        });
        const stats = useStatus();
        await stats.loadStatus();
        await stats.loadApiHealth();
        expect(stats.healthState.value).toBe("bad");
        expect(stats.apiState.value).toBe("ok");
        expect(stats.apiTitle.value).toBe("API 正常，可以取一言");
    });

    it("缓存齐全但 API 失败：API 与 KV 分开显示", async () => {
        globalThis.fetch = vi.fn().mockImplementation((url) => {
            if (url.startsWith("/status")) {
                return Promise.resolve({ ok: true, json: async () => ({
                    ok: true,
                    version: "5.0.2",
                    sentenceVersion: "abc123",
                    timestamp: 1794938934000,
                    kv: { bound: true, indexCached: false, categoriesCached: 12, categoriesTotal: 12, sentencesCached: 11277  },
                }) });
            }
            return Promise.resolve({ ok: false, status: 500 });
        });
        const stats = useStatus();
        await stats.loadStatus();
        await stats.loadApiHealth();
        expect(stats.healthState.value).toBe("ok");
        expect(stats.apiState.value).toBe("bad");
        expect(stats.apiTitle.value).toBe("API 异常，请查看下方详情");
    });

    it("API 探针请求失败时状态为未知", async () => {
        globalThis.fetch = vi.fn().mockImplementation((url) => {
            if (url.startsWith("/status")) {
                return Promise.resolve({ ok: true, json: async () => ({ ok: true, kv: { bound: true, categoriesCached: 12, categoriesTotal: 12 } }) });
            }
            return Promise.reject(new Error("network error"));
        });
        const stats = useStatus();
        await stats.loadStatus();
        await stats.loadApiHealth();
        expect(stats.apiState.value).toBe("unknown");
        expect(stats.apiTitle.value).toContain("暂不可用");
    });

    it("API 返回数据无效时状态为异常", async () => {
        mockFetchByUrl({
            "/api": { id: 1, type: "a" },
        });
        const stats = useStatus();
        await stats.loadApiHealth();
        expect(stats.apiState.value).toBe("bad");
    });
});

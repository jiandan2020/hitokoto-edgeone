import { ref, computed } from "vue";

const dateFormat = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
});

function formatDate(value) {
    return dateFormat.format(new Date(value));
}

function fetchJson(url, timeoutMs = 10000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    return fetch(url, { cache: "no-store", signal: controller.signal })
        .then((response) => {
            if (!response.ok) {
                throw new Error("unavailable");
            }
            return response.json();
        })
        .finally(() => clearTimeout(timer));
}

export function useStatus() {
    const status = ref(null);
    const statusError = ref(false);
    const apiOk = ref(null);
    const apiBusy = ref(false);
    const latencyMs = ref(null);
    const lastUpdated = ref(null);
    const refreshing = ref(false);
    const statusBusy = ref(false);
    const allBusy = ref(false);

    const healthOk = computed(() => Boolean(status.value && status.value.ok));
    const healthState = computed(() => {
        if (statusError.value) {
            return "unknown";
        }
        return healthOk.value ? "ok" : "bad";
    });
    const healthTitle = computed(() => {
        if (statusError.value) {
            return "运行状态暂不可用，请稍后再试。";
        }
        return healthOk.value ? "一切正常，缓存已生效" : "有项目异常，请查看下方 KV 状态";
    });
    // API 可用性：直接请求 /api 判断（与 KV 缓存状态分开显示）。
    // KV 未绑定或没热完时 API 仍可能正常；反过来缓存齐全也不代表 API 能用。
    const apiState = computed(() => {
        if (apiOk.value === null) {
            return "unknown";
        }
        return apiOk.value ? "ok" : "bad";
    });
    const apiTitle = computed(() => {
        if (apiOk.value === null) {
            return "API 状态暂不可用，请稍后再试。";
        }
        return apiOk.value ? "API 正常，可以取一言" : "API 异常，请查看下方详情";
    });
    const healthVersion = computed(() => {
        if (!status.value) {
            return "";
        }
        const version = status.value.version || "未知";
        const sentence = status.value.sentenceVersion ? ` · 语料 ${status.value.sentenceVersion.slice(0, 12)}` : "";
        return `API v${version}${sentence}`;
    });
    const healthTime = computed(() => {
        if (!status.value || !status.value.timestamp) {
            return "";
        }
        return `检查于 ${formatDate(status.value.timestamp)}（北京时间）`;
    });

    const kvCards = computed(() => {
        const kv = (status.value && status.value.kv) || {};
        const catOk = (kv.categoriesTotal || 0) > 0 && kv.categoriesCached === kv.categoriesTotal;
        return [
            { label: "KV 绑定", state: kv.bound ? "ok" : "bad", value: kv.bound ? "已绑定" : "未绑定", sub: kv.bound ? "变量 hitokoto_kv" : "请在控制台绑定" },
            { label: "分类缓存", state: catOk ? "ok" : "bad", value: `${kv.categoriesCached || 0} / ${kv.categoriesTotal || 0} 类`, sub: `${(kv.sentencesCached || 0).toLocaleString("zh-CN")} 条句子` },
        ];
    });

    // API 可用性：直接请求 /api 判断（与 KV 缓存状态分开显示）。
    // response.ok 为假或返回数据无效 → false（API 异常）；
    // 请求本身失败（网络/超时）→ null（探测结果暂不可用）。
    async function loadApiHealth() {
        if (apiBusy.value) {
            return;
        }
        apiBusy.value = true;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        try {
            const response = await fetch("/api", { cache: "no-store", signal: controller.signal });
            if (!response.ok) {
                apiOk.value = false;
                return;
            }
            const data = await response.json();
            apiOk.value = typeof data.hitokoto === "string" && data.hitokoto.length > 0;
        } catch {
            apiOk.value = null;
        } finally {
            clearTimeout(timer);
            apiBusy.value = false;
        }
    }

    async function loadStatus() {
        if (statusBusy.value) {
            return;
        }
        statusBusy.value = true;
        const start = performance.now();
        try {
            const data = await fetchJson("/status?format=json&probe=read");
            status.value = data;
            statusError.value = false;
            latencyMs.value = Math.round(performance.now() - start);
        } catch {
            status.value = null;
            statusError.value = true;
            latencyMs.value = null;
        } finally {
            statusBusy.value = false;
        }
    }

    async function loadAll() {
        if (allBusy.value) {
            return;
        }
        allBusy.value = true;
        refreshing.value = true;
        try {
            await Promise.all([loadStatus(), loadApiHealth()]);
            lastUpdated.value = new Date();
        } finally {
            allBusy.value = false;
            refreshing.value = false;
        }
    }

    return {
        status,
        statusError,
        latencyMs,
        lastUpdated,
        refreshing,
        healthOk,
        healthState,
        healthTitle,
        apiState,
        apiTitle,
        healthVersion,
        healthTime,
        kvCards,
        loadStatus,
        loadApiHealth,
        loadAll,
        formatDate,
    };
}

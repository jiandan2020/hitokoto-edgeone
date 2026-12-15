<template>
    <div class="stats-view">
        <div class="container">
            <header class="stats-header">
                <p class="eyebrow">HITOKOTO · STATUS</p>
                <h1>运行状况</h1>
                <p class="intro">hitokoto.xzccs.top · 一言运行状态</p>
            </header>

            <section class="card hero" aria-label="运行状态总览">
                <div class="hero-main">
                    <span class="pill" :class="apiState">{{ apiPillText }}</span>
                    <div class="hero-title">{{ apiTitle }}</div>
                    <div class="meta">{{ kvSummaryText }}</div>
                    <div class="meta">{{ healthVersion }}</div>
                    <div class="meta">{{ healthTime }}</div>
                </div>
                <div class="hero-side">
                    <button class="btn ghost" type="button" :disabled="refreshing" @click="loadAll">刷新数据</button>
                    <div class="meta">{{ updatedText }}</div>
                </div>
            </section>

            <div class="cards">
                <div class="card">
                    <div class="label">接口往返</div>
                    <div class="value" :class="{ loading: latencyMs === null }">{{ latencyText }}</div>
                    <div class="sub">最近一次状态探针的往返耗时</div>
                </div>
            </div>

            <section class="card">
                <h2>KV 缓存状态</h2>
                <p class="note">KV 状态由运行状态探针提供。</p>
                <p v-if="statusError" class="note error" role="status">运行状态暂不可用，请稍后再试。</p>
                <div v-else class="kv-grid">
                    <div v-for="card in kvCards" :key="card.label" class="kv-card">
                        <div class="kv-head">
                            <span class="kv-dot" :class="card.state"></span>
                            <span class="kv-label">{{ card.label }}</span>
                        </div>
                        <div class="kv-value">{{ card.value }}</div>
                        <div class="kv-sub">{{ card.sub }}</div>
                    </div>
                </div>
            </section>
        </div>
    </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted } from "vue";
import { useStatus } from "../composables/useStatus.js";

const {
    statusError,
    latencyMs,
    lastUpdated,
    refreshing,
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
} = useStatus();

const apiPillText = computed(() => {
    if (apiState.value === "unknown") {
        return "● API 状态暂不可用";
    }
    return apiState.value === "ok" ? "● API 正常" : "● API 异常";
});

// KV 缓存状态单独一行，与 API 可用性分开显示。
const kvSummaryText = computed(() => {
    if (statusError.value) {
        return "KV 缓存：状态暂不可用";
    }
    return `KV 缓存：${healthTitle.value}`;
});

const updatedText = computed(() => {
    if (refreshing.value) {
        return "正在刷新…";
    }
    if (!lastUpdated.value) {
        return "运行状态每分钟自动刷新一次。";
    }
    return `更新于 ${formatDate(lastUpdated.value)}（北京时间）· 运行状态每分钟自动刷新一次。`;
});

const latencyText = computed(() => (latencyMs.value === null ? "暂无数据" : `${latencyMs.value} ms`));

let statusTimer = null;

onMounted(() => {
    loadAll();
    statusTimer = setInterval(() => {
        loadStatus();
        loadApiHealth();
    }, 60000);
});

onUnmounted(() => {
    if (statusTimer) {
        clearInterval(statusTimer);
    }
});
</script>

<style scoped>
.stats-view {
    padding-bottom: 64px;
}

.stats-header {
    padding: 56px 0 8px;
}

.eyebrow {
    margin: 0 0 12px;
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0.12em;
    color: var(--color-primary);
}

.stats-header h1 {
    margin: 0 0 8px;
    font-size: clamp(30px, 5vw, 42px);
}

.intro {
    margin: 0;
    font-size: 16px;
    color: var(--color-text-secondary);
}

.card {
    padding: 24px 28px;
    border-radius: var(--radius-xl);
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    box-shadow: var(--shadow-sm);
    margin-bottom: 20px;
}

.card h2 {
    margin: 0 0 8px;
    font-size: 20px;
}

.label {
    font-size: 14px;
    color: var(--color-text-secondary);
}

.value {
    font-size: 40px;
    font-weight: 500;
    line-height: 1.2;
    margin: 12px 0 0;
    overflow-wrap: anywhere;
    color: var(--color-primary);
    font-variant-numeric: tabular-nums;
}

.value.loading {
    color: transparent;
    background: linear-gradient(90deg, var(--color-surface-variant), var(--color-border), var(--color-surface-variant));
    background-size: 200% 100%;
    animation: shimmer 1.4s linear infinite;
    border-radius: 8px;
    min-height: 44px;
}

@keyframes shimmer {
    to {
        background-position: -200% 0;
    }
}

.sub {
    font-size: 13px;
    color: var(--color-text-secondary);
    margin-top: 6px;
    min-height: 20px;
}

.note {
    font-size: 13px;
    color: var(--color-text-secondary);
    line-height: 1.6;
}

.error {
    color: var(--color-error);
}

.pill {
    display: inline-flex;
    align-items: center;
    min-height: 32px;
    padding: 0 16px;
    border-radius: var(--radius-full);
    font-size: 14px;
    font-weight: 500;
}

.pill.ok {
    background: var(--color-success-container);
    color: var(--color-on-success-container);
}

.pill.bad {
    background: var(--color-error-container);
    color: var(--color-on-error-container);
}

.pill.unknown {
    background: var(--color-surface-variant);
    color: var(--color-text-secondary);
}

.hero {
    display: flex;
    flex-wrap: wrap;
    gap: 16px 24px;
    align-items: center;
    justify-content: space-between;
    margin: 28px 0;
}

.hero-main {
    display: flex;
    flex-direction: column;
    gap: 6px;
}

.hero-title {
    font-size: 22px;
    font-weight: 500;
    line-height: 1.3;
}

.hero-side {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 8px;
}

.hero-side .meta {
    font-size: 13px;
    color: var(--color-text-secondary);
    text-align: right;
}

.btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 40px;
    padding: 0 24px;
    border-radius: var(--radius-full);
    font-size: 14px;
    font-weight: 500;
    border: 1px solid transparent;
    transition: all var(--transition-fast);
}

.btn.ghost {
    background: transparent;
    color: var(--color-primary);
    border-color: var(--color-border);
}

.btn.ghost:hover:not(:disabled) {
    background: var(--color-primary-container);
}

.btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
}

.cards {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
    gap: 16px;
    margin: 28px 0;
}

.cards .card {
    margin-bottom: 0;
}

.kv-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
    gap: 16px;
    margin-top: 16px;
}

.kv-card {
    padding: 16px 18px;
    border-radius: 16px;
    background: var(--color-surface-variant);
}

.kv-head {
    display: flex;
    align-items: center;
    gap: 8px;
}

.kv-dot {
    flex: none;
    width: 10px;
    height: 10px;
    border-radius: 50%;
}

.kv-dot.ok {
    background: #2e7d32;
}

.kv-dot.bad {
    background: #c62828;
}

.kv-dot.idle {
    background: #9c8a8f;
}

.kv-label {
    font-size: 13px;
    color: var(--color-text-secondary);
}

.kv-value {
    font-size: 22px;
    font-weight: 500;
    line-height: 1.4;
    margin-top: 8px;
    font-variant-numeric: tabular-nums;
}

.kv-sub {
    font-size: 12px;
    color: var(--color-text-secondary);
    margin-top: 2px;
}

.mini-row {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: 12px;
    margin: 16px 0 4px;
}

.mini {
    padding: 16px;
    border-radius: 16px;
    background: var(--color-surface-variant);
}

.mini .label {
    font-size: 13px;
}

.mini .num {
    font-size: 22px;
    font-weight: 500;
    line-height: 1.5;
    margin-top: 4px;
    font-variant-numeric: tabular-nums;
}

@media (max-width: 600px) {
    .card {
        padding: 20px;
    }

    .hero-side {
        align-items: flex-start;
    }

    .hero-side .meta {
        text-align: left;
    }

    .kv-grid {
        grid-template-columns: 1fr;
    }
}

@media (prefers-reduced-motion: reduce) {
    .value.loading {
        animation: none;
    }
}
</style>

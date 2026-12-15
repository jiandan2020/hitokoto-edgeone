<template>
    <div class="docs-view">
        <header class="docs-header">
            <div class="container">
                <p class="eyebrow">HITOKOTO · 接口文档</p>
                <h1>接口文档</h1>
                <p class="intro">一言 API 提供中文随机语录服务，支持按分类与长度区间筛选，并提供 JSON、纯文本与 JavaScript 三种输出格式。以下内容与仓库中的接口契约文档保持一致。</p>
                <a class="btn btn-primary" href="/api" target="_blank" rel="noopener">试试接口 ↗</a>
            </div>
        </header>
        <div class="container">
            <article class="md-body" v-html="contractHtml"></article>
            <section class="playground-card">
                <ApiPlayground />
            </section>
        </div>
    </div>
</template>

<script setup>
import { computed } from "vue";
import ApiPlayground from "../components/ApiPlayground.vue";
import { renderMarkdown } from "../utils/markdown.js";
import contractMarkdown from "../../docs/api-contract.md?raw";

const contractHtml = computed(() => renderMarkdown(contractMarkdown));
</script>

<style scoped>
.docs-view {
    padding-bottom: 64px;
}

.docs-header {
    padding: 56px 0 32px;
}

.eyebrow {
    margin: 0 0 12px;
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0.12em;
    color: var(--color-primary);
}

.docs-header h1 {
    margin: 0 0 12px;
    font-size: clamp(30px, 5vw, 42px);
}

.intro {
    margin: 0 0 20px;
    max-width: 720px;
    font-size: 16px;
    color: var(--color-text-secondary);
    line-height: 1.7;
}

.btn {
    display: inline-block;
    padding: 11px 24px;
    border-radius: var(--radius-full);
    font-size: 15px;
    font-weight: 600;
    border: 1px solid transparent;
    transition: all var(--transition-fast);
}

.btn-primary {
    background: var(--color-primary);
    color: #fff;
}

.btn-primary:hover {
    background: var(--color-primary-hover);
    text-decoration: none;
}

.md-body,
.playground-card {
    background: var(--color-surface);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-xl);
    padding: 28px 30px;
    margin-bottom: 20px;
    box-shadow: var(--shadow-sm);
}

.md-body :deep(h1) {
    display: none;
}

.md-body :deep(h2) {
    margin: 28px 0 14px;
    font-size: 22px;
}

.md-body :deep(h2:first-of-type) {
    margin-top: 0;
}

.md-body :deep(h3) {
    margin: 22px 0 10px;
    font-size: 17px;
}

.md-body :deep(p),
.md-body :deep(li) {
    line-height: 1.75;
    color: var(--color-text-secondary);
}

.md-body :deep(p) {
    margin: 0 0 12px;
}

.md-body :deep(ul),
.md-body :deep(ol) {
    margin: 0 0 12px;
    padding-left: 22px;
}

.md-body :deep(code) {
    padding: 2px 6px;
    background: var(--color-surface-variant);
    border-radius: 6px;
    font-size: 0.92em;
    word-break: break-all;
}

.md-body :deep(.md-code) {
    margin: 0 0 12px;
    padding: 14px 16px;
    background: var(--color-surface-variant);
    border-radius: var(--radius-md);
    overflow-x: auto;
}

.md-body :deep(.md-code code) {
    padding: 0;
    background: transparent;
    word-break: normal;
    white-space: pre;
}

.md-body :deep(.md-table-wrap) {
    overflow-x: auto;
    margin: 0 0 12px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-md);
}

.md-body :deep(table) {
    width: 100%;
    border-collapse: collapse;
    font-size: 14px;
}

.md-body :deep(th),
.md-body :deep(td) {
    padding: 10px 14px;
    text-align: left;
    border-bottom: 1px solid var(--color-border);
    vertical-align: top;
    line-height: 1.6;
    color: var(--color-text-secondary);
}

.md-body :deep(tr:last-child th),
.md-body :deep(tr:last-child td) {
    border-bottom: 0;
}

.md-body :deep(th) {
    background: var(--color-surface-variant);
    font-weight: 700;
    white-space: nowrap;
    color: var(--color-text);
}

@media (max-width: 600px) {
    .docs-header {
        padding: 36px 0 24px;
    }

    .md-body,
    .playground-card {
        padding: 20px 16px;
    }

    .md-body :deep(h2) {
        font-size: 20px;
    }

    .md-body :deep(table) {
        font-size: 13px;
    }

    .md-body :deep(th),
    .md-body :deep(td) {
        padding: 8px 10px;
    }
}
</style>

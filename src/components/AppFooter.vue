<template>
    <footer class="app-footer">
        <div class="container footer-inner">
            <nav class="footer-links" aria-label="页脚导航">
                <RouterLink to="/docs">接口文档</RouterLink>
                <span class="sep">·</span>
                <RouterLink to="/stats">运行状况</RouterLink>
                <span class="sep">·</span>
                <a href="https://github.com/hitokoto-osc/sentences-bundle" target="_blank" rel="noopener">语句数据</a>
                <span class="sep">·</span>
                <a href="https://github.com/jiandan2020/hitokoto-edgeone" target="_blank" rel="noopener">项目源码</a>
            </nav>
            <p v-if="apiVersion || bundleVersion" class="version-info" aria-busy="false">
                <template v-if="apiVersion">API 版本：v{{ apiVersion }}</template><template v-if="apiVersion && bundleVersion"> · </template><template v-if="bundleVersion">句子库版本：{{ bundleVersion }}</template>
            </p>
            <a v-if="showIcp" class="icp-link" href="https://beian.miit.gov.cn/" target="_blank" rel="noopener"><img src="/icp-beian.png" alt="备案" class="icp-icon" />赣ICP备2025074916号-1</a>
        </div>
    </footer>
</template>

<script setup>
import { ref, onMounted } from "vue";

// 版本信息构建时注入（vite.config.js 的 define），不再运行时请求
// /package.json 与 /version.json，显示与部署产物一致。
const apiVersion = typeof __API_VERSION__ === "string" ? __API_VERSION__ : "";
const bundleVersion = typeof __BUNDLE_VERSION__ === "string" ? __BUNDLE_VERSION__ : "";

// 备案号只在国内节点展示。海外专线域名直接隐藏；主域名按地域分流，
// 靠同源响应头判断平台，Cloudflare 带 cf-ray，EdgeOne 不带。
const hostname = typeof window !== "undefined" ? window.location.hostname : "";
const showIcp = ref(!hostname.startsWith("global.") && !hostname.endsWith(".pages.dev"));

onMounted(async () => {
    if (!showIcp.value) {
        return;
    }
    try {
        const response = await fetch("/status", { cache: "no-store" });
        if (response.headers.get("cf-ray")) {
            showIcp.value = false;
        }
        response.body?.cancel();
    } catch {
        // 检测失败保持展示，国内合规优先。
    }
});
</script>

<style scoped>
.app-footer {
    padding: 32px 0 28px;
    border-top: 1px solid var(--color-border);
}

.footer-inner {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    text-align: center;
}

.footer-links {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    justify-content: center;
    font-size: 14px;
}

.footer-links a {
    color: var(--color-text-secondary);
}

.footer-links a:hover {
    color: var(--color-primary);
}

.sep {
    color: var(--color-text-muted);
}

.version-info {
    margin: 0;
    font-size: 13px;
    line-height: 1.7;
    color: var(--color-text-muted);
}

.icp-link {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    color: var(--color-text-muted);
    padding: 4px 14px;
    border: 1px solid var(--color-border);
    border-radius: var(--radius-full);
}

.icp-link:hover {
    color: var(--color-primary);
    text-decoration: none;
}

.icp-icon {
    height: 15px;
    width: auto;
}
</style>

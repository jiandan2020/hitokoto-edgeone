import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

// 页脚版本信息构建时注入，省去运行时请求 /package.json 与
// /version.json，显示版本与部署产物天然一致。
const apiVersion = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version;
const bundleVersion = JSON.parse(readFileSync(new URL("./version.json", import.meta.url), "utf8")).bundle_version;

export default defineConfig({
    // EdgeOne Makers 以 dist/ 为静态根目录；产物与静态数据文件都输出到 dist/，
    // 页面入口 dist/index.html 由 SPA fallback 在 /、/docs、/stats 返回，
    // /api 等接口仍由 edge-functions 处理，不会被改写。
    base: "/",
    plugins: [vue()],
    define: {
        __API_VERSION__: JSON.stringify(apiVersion),
        __BUNDLE_VERSION__: JSON.stringify(bundleVersion),
    },
    build: {
        outDir: "dist",
        emptyOutDir: true,
        sourcemap: false,
        chunkSizeWarningLimit: 200,
        rollupOptions: {
            output: {
                manualChunks: {
                    vue: ["vue", "vue-router"],
                },
            },
        },
    },
});

import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";
import vue from "@vitejs/plugin-vue";

// 与 vite.config.js 一致的构建时版本注入，测试里页脚直接用常量。
const apiVersion = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version;
const bundleVersion = JSON.parse(readFileSync(new URL("./version.json", import.meta.url), "utf8")).bundle_version;

export default defineConfig({
    plugins: [vue()],
    define: {
        __API_VERSION__: JSON.stringify(apiVersion),
        __BUNDLE_VERSION__: JSON.stringify(bundleVersion),
    },
    test: {
        environment: "jsdom",
        include: ["src/**/*.test.js"],
        globals: false,
    },
});

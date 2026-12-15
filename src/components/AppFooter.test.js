import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createRouter, createWebHistory } from "vue-router";
import { readFileSync } from "node:fs";
import AppFooter from "./AppFooter.vue";

const apiVersion = JSON.parse(readFileSync("package.json", "utf8")).version;
const bundleVersion = JSON.parse(readFileSync("version.json", "utf8")).bundle_version;

function makeRouter() {
    return createRouter({
        history: createWebHistory(),
        routes: [
            { path: "/", component: { template: "<div />" } },
            { path: "/docs", component: { template: "<div />" } },
            { path: "/stats", component: { template: "<div />" } },
        ],
    });
}

describe("AppFooter", () => {
    let originalFetch;

    beforeEach(() => {
        originalFetch = globalThis.fetch;
    });

    afterEach(() => {
        globalThis.fetch = originalFetch;
        vi.restoreAllMocks();
    });

    it("备案链接带备案图标", async () => {
        globalThis.fetch = vi.fn().mockResolvedValue({ headers: new Headers(), body: null });
        const wrapper = mount(AppFooter, { global: { plugins: [makeRouter()] } });
        await flushPromises();
        const icpLink = wrapper.find(".icp-link");
        expect(icpLink.exists()).toBe(true);
        expect(icpLink.text()).toContain("赣ICP备2025074916号-1");
        const icon = icpLink.find("img.icp-icon");
        expect(icon.exists()).toBe(true);
        expect(icon.attributes("src")).toBe("/icp-beian.png");
    });

    it("海外节点（cf-ray 响应头）不显示备案号", async () => {
        globalThis.fetch = vi.fn().mockResolvedValue({ headers: new Headers({ "cf-ray": "abc-LAX" }), body: null });
        const wrapper = mount(AppFooter, { global: { plugins: [makeRouter()] } });
        await flushPromises();
        expect(wrapper.find(".icp-link").exists()).toBe(false);
    });

    it("显示构建时注入的 API 版本与句子库版本", async () => {
        globalThis.fetch = vi.fn().mockResolvedValue({ headers: new Headers(), body: null });
        const wrapper = mount(AppFooter, { global: { plugins: [makeRouter()] } });
        await flushPromises();
        const info = wrapper.find(".version-info");
        expect(info.exists()).toBe(true);
        const text = info.text();
        expect(text).toContain(`API 版本：v${apiVersion}`);
        expect(text).toContain(`句子库版本：${bundleVersion}`);
        expect(text).not.toContain("当前");
        expect(text).not.toContain("更新时间");
        expect(text).not.toContain("北京时间");
    });
});

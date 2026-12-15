import { describe, it, expect } from "vitest";
import { renderMarkdown } from "./markdown.js";

describe("renderMarkdown", () => {
    it("渲染标题、段落与行内格式", () => {
        const html = renderMarkdown("# 标题\n\n正文含 `code` 与 **加粗** 和 [链接](https://example.com)。");
        expect(html).toContain("<h1>标题</h1>");
        expect(html).toContain("<code>code</code>");
        expect(html).toContain("<strong>加粗</strong>");
        expect(html).toContain("<a href=\"https://example.com\" target=\"_blank\" rel=\"noopener noreferrer\">链接</a>");
    });

    it("渲染表格与代码块并转义 HTML", () => {
        const html = renderMarkdown("| 参数 | 说明 |\n| --- | --- |\n| `c` | 分类 <b> |\n\n```bash\ncurl '<x>'\n```");
        expect(html).toContain("<th>参数</th>");
        expect(html).toContain("<td><code>c</code></td>");
        expect(html).toContain("分类 &lt;b&gt;");
        expect(html).toContain("curl '&lt;x&gt;'");
    });

    it("改写仓库相对链接", () => {
        const html = renderMarkdown("[许可证](../LICENSE) 与 [README](../README.md)");
        expect(html).toContain("href=\"/LICENSE\"");
        expect(html).toContain("href=\"https://github.com/jiandan2020/hitokoto-edgeone/blob/main/README.md\"");
    });

    it("渲染无序与有序列表", () => {
        const html = renderMarkdown("- 甲\n- 乙\n\n1. 一\n2. 二");
        expect(html).toContain("<ul><li>甲</li><li>乙</li></ul>");
        expect(html).toContain("<ol><li>一</li><li>二</li></ol>");
    });
});

// 轻量 Markdown 渲染器，只覆盖接口契约文档用到的语法子集。
// 输入是仓库内受信任的文档，仍统一转义 HTML 后再生成标签。
function escapeHtml(text) {
    return text
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll("\"", "&quot;");
}

// 仓库相对链接在站内没有对应页面，改写为可访问地址。
function rewriteHref(href) {
    if (href === "../LICENSE") {
        return "/LICENSE";
    }
    if (href.startsWith("../")) {
        return `https://github.com/jiandan2020/hitokoto-edgeone/blob/main/${href.slice(3)}`;
    }
    return href;
}

function renderInline(text) {
    let html = escapeHtml(text);
    html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
    html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    html = html.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, href) => {
        const target = rewriteHref(href.replaceAll("&amp;", "&"));
        const external = target.startsWith("http") ? " target=\"_blank\" rel=\"noopener noreferrer\"" : "";
        return `<a href="${escapeHtml(target)}"${external}>${label}</a>`;
    });
    return html;
}

function splitTableRow(line) {
    return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
}

function isTableSeparator(line) {
    return /^\|?[\s:|-]+\|?$/.test(line.trim()) && line.includes("-");
}

export function renderMarkdown(source) {
    const lines = source.replaceAll("\r\n", "\n").split("\n");
    const blocks = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        if (!line.trim()) {
            i++;
            continue;
        }
        const fence = line.match(/^```(\w*)\s*$/);
        if (fence) {
            const code = [];
            i++;
            while (i < lines.length && !/^```\s*$/.test(lines[i])) {
                code.push(lines[i]);
                i++;
            }
            i++;
            blocks.push(`<pre class="md-code"><code>${escapeHtml(code.join("\n"))}</code></pre>`);
            continue;
        }
        const heading = line.match(/^(#{1,4})\s+(.*)$/);
        if (heading) {
            const level = heading[1].length;
            blocks.push(`<h${level}>${renderInline(heading[2].trim())}</h${level}>`);
            i++;
            continue;
        }
        if (line.trim().startsWith("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
            const header = splitTableRow(line);
            i += 2;
            const rows = [];
            while (i < lines.length && lines[i].trim().startsWith("|")) {
                rows.push(splitTableRow(lines[i]));
                i++;
            }
            const head = header.map((cell) => `<th>${renderInline(cell)}</th>`).join("");
            const body = rows.map((row) => `<tr>${row.map((cell) => `<td>${renderInline(cell)}</td>`).join("")}</tr>`).join("");
            blocks.push(`<div class="md-table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`);
            continue;
        }
        if (/^\s*[-*]\s+/.test(line)) {
            const items = [];
            while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
                items.push(lines[i].replace(/^\s*[-*]\s+/, ""));
                i++;
            }
            blocks.push(`<ul>${items.map((item) => `<li>${renderInline(item)}</li>`).join("")}</ul>`);
            continue;
        }
        if (/^\s*\d+\.\s+/.test(line)) {
            const items = [];
            while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
                items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
                i++;
            }
            blocks.push(`<ol>${items.map((item) => `<li>${renderInline(item)}</li>`).join("")}</ol>`);
            continue;
        }
        const paragraph = [line.trim()];
        i++;
        while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|```|\||\s*[-*]\s|\s*\d+\.\s)/.test(lines[i])) {
            paragraph.push(lines[i].trim());
            i++;
        }
        blocks.push(`<p>${renderInline(paragraph.join(""))}</p>`);
    }
    return blocks.join("\n");
}

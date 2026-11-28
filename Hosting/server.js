const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");

const root = __dirname;
const sitesRoot = path.join(root, "storage", "sites");
const port = Number(process.env.PORT) || 3000;
const maxRequestSize = 9 * 1024 * 1024;
const maxFileSize = 2 * 1024 * 1024;
const allowedFiles = new Set(["index.html", "style.css", "script.js"]);
const contentTypes = {
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8"
};

class HttpError extends Error {
    constructor(statusCode, message) {
        super(message);
        this.statusCode = statusCode;
    }
}

function send(response, statusCode, body, contentType = "application/json; charset=utf-8", headers = {}) {
    const content = Buffer.isBuffer(body) ? body : Buffer.from(body);
    response.writeHead(statusCode, {
        "Content-Type": contentType,
        "Content-Length": content.length,
        "X-Content-Type-Options": "nosniff",
        ...headers
    });
    response.end(content);
}

function sendJson(response, statusCode, value) {
    send(response, statusCode, JSON.stringify(value));
}

async function readJson(request) {
    const chunks = [];
    let size = 0;

    for await (const chunk of request) {
        size += chunk.length;
        if (size > maxRequestSize) {
            throw new HttpError(413, "Ukuran total file terlalu besar.");
        }
        chunks.push(chunk);
    }

    try {
        return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
        throw new HttpError(400, "Data upload tidak valid.");
    }
}

function slugify(value) {
    return String(value || "")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48)
        .replace(/-+$/g, "") || "website";
}

function addAssetReferences(html, siteName, files) {
    let result = html;

    if (files["style.css"] && !/<link\b[^>]*\bhref\s*=\s*(["'])[^"']*style\.css(?:[?#][^"']*)?\1/i.test(result)) {
        const link = `<link rel="stylesheet" href="/sites/${siteName}/style.css">`;
        const head = /<head\b[^>]*>/i;
        const htmlTag = /<html\b[^>]*>/i;
        if (head.test(result)) {
            result = result.replace(head, (match) => `${match}\n    ${link}`);
        } else if (htmlTag.test(result)) {
            result = result.replace(htmlTag, (match) => `${match}\n<head>${link}</head>`);
        } else {
            result = `${link}\n${result}`;
        }
    }

    if (files["script.js"] && !/<script\b[^>]*\bsrc\s*=\s*(["'])[^"']*script\.js(?:[?#][^"']*)?\1/i.test(result)) {
        const script = `<script src="/sites/${siteName}/script.js"></script>`;
        if (/<\/body\s*>/i.test(result)) {
            result = result.replace(/<\/body\s*>/i, `${script}\n</body>`);
        } else {
            result += `\n${script}`;
        }
    }

    return result;
}

async function createSite(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
        throw new HttpError(400, "Data upload tidak valid.");
    }

    const { name, files } = data;
    if (!files || typeof files !== "object" || Array.isArray(files)) {
        throw new HttpError(400, "File website tidak ditemukan.");
    }

    const filenames = Object.keys(files);
    if (filenames.some((filename) => !allowedFiles.has(filename))) {
        throw new HttpError(400, "Hanya index.html, style.css, dan script.js yang didukung.");
    }
    if (!Object.prototype.hasOwnProperty.call(files, "index.html")) {
        throw new HttpError(400, "File index.html wajib disertakan.");
    }
    if (filenames.some((filename) => typeof files[filename] !== "string")) {
        throw new HttpError(400, "Isi file harus berupa teks.");
    }

    const totalSize = filenames.reduce(
        (total, filename) => total + Buffer.byteLength(files[filename], "utf8"),
        0
    );
    if (filenames.some((filename) => Buffer.byteLength(files[filename], "utf8") > maxFileSize)) {
        throw new HttpError(413, "Ukuran setiap file maksimal 2 MB.");
    }
    if (totalSize > maxRequestSize) {
        throw new HttpError(413, "Ukuran total file terlalu besar.");
    }

    await fs.mkdir(sitesRoot, { recursive: true });

    const baseName = slugify(name);
    let siteName = baseName;
    let suffix = 2;
    let siteDirectory;
    while (true) {
        siteDirectory = path.join(sitesRoot, siteName);
        try {
            await fs.mkdir(siteDirectory);
            break;
        } catch (error) {
            if (error.code !== "EEXIST") throw error;
            siteName = `${baseName.slice(0, 43)}-${suffix++}`;
        }
    }

    try {
        const content = {
            ...files,
            "index.html": addAssetReferences(files["index.html"], siteName, files)
        };
        await Promise.all(
            Object.entries(content).map(([filename, value]) =>
                fs.writeFile(path.join(siteDirectory, filename), value, "utf8")
            )
        );
    } catch (error) {
        await fs.rm(siteDirectory, { recursive: true, force: true });
        throw error;
    }

    return { name: siteName, url: `/sites/${siteName}/` };
}

async function listSites() {
    await fs.mkdir(sitesRoot, { recursive: true });
    const entries = await fs.readdir(sitesRoot, { withFileTypes: true });
    const sites = [];

    for (const entry of entries) {
        if (!entry.isDirectory() || !/^[a-z0-9-]+$/.test(entry.name)) continue;
        try {
            const index = await fs.stat(path.join(sitesRoot, entry.name, "index.html"));
            if (index.isFile()) {
                sites.push({ name: entry.name, url: `/sites/${entry.name}/` });
            }
        } catch (error) {
            if (error.code !== "ENOENT") throw error;
        }
    }

    sites.sort((left, right) => left.name.localeCompare(right.name));
    return sites;
}

async function deleteSite(siteName) {
    const siteDirectory = path.join(sitesRoot, siteName);

    try {
        const stats = await fs.lstat(siteDirectory);
        if (!stats.isDirectory() || stats.isSymbolicLink()) {
            throw new HttpError(404, "Website tidak ditemukan.");
        }
        await fs.rm(siteDirectory, { recursive: true });
    } catch (error) {
        if (error.code === "ENOENT") {
            throw new HttpError(404, "Website tidak ditemukan.");
        }
        throw error;
    }

    return { deleted: siteName };
}

async function serveFile(response, filePath, isHostedSite) {
    let content;
    try {
        content = await fs.readFile(filePath);
    } catch (error) {
        if (error.code === "ENOENT" || error.code === "EISDIR") {
            sendJson(response, 404, { error: "File tidak ditemukan." });
            return;
        }
        throw error;
    }

    const headers = { "Cache-Control": "no-store" };
    if (isHostedSite && path.basename(filePath).toLowerCase() === "index.html") {
        headers["Content-Security-Policy"] = "sandbox allow-scripts allow-forms allow-popups allow-modals";
    }
    send(response, 200, content, contentTypes[path.extname(filePath).toLowerCase()] || "application/octet-stream", headers);
}

async function handleRequest(request, response) {
    const url = new URL(request.url, "http://localhost");
    const pathname = url.pathname;

    if (request.method === "GET" && pathname === "/api/sites") {
        sendJson(response, 200, { sites: await listSites() });
        return;
    }

    if (request.method === "POST" && pathname === "/api/sites") {
        const result = await createSite(await readJson(request));
        sendJson(response, 201, result);
        return;
    }

    const deleteMatch = pathname.match(/^\/api\/sites\/([a-z0-9-]+)$/);
    if (request.method === "DELETE" && deleteMatch) {
        sendJson(response, 200, await deleteSite(deleteMatch[1]));
        return;
    }

    if (request.method === "GET" || request.method === "HEAD") {
        if (pathname === "/" || pathname === "/index.html") {
            await serveFile(response, path.join(root, "index.html"), false);
            return;
        }
        if (pathname === "/style.css" || pathname === "/script.js") {
            await serveFile(response, path.join(root, pathname.slice(1)), false);
            return;
        }

        const siteMatch = pathname.match(/^\/sites\/([a-z0-9-]+)(?:\/(.*))?$/);
        if (siteMatch) {
            let relativePath = siteMatch[2] || "index.html";
            try {
                relativePath = decodeURIComponent(relativePath);
            } catch {
                throw new HttpError(400, "Alamat file tidak valid.");
            }

            const siteDirectory = path.resolve(sitesRoot, siteMatch[1]);
            const filePath = path.resolve(siteDirectory, relativePath);
            const fromSite = path.relative(siteDirectory, filePath);
            if (fromSite === ".." || fromSite.startsWith(`..${path.sep}`) || path.isAbsolute(fromSite)) {
                throw new HttpError(404, "File tidak ditemukan.");
            }

            await serveFile(response, filePath, true);
            return;
        }
    }

    sendJson(response, 404, { error: "Halaman tidak ditemukan." });
}

const server = http.createServer((request, response) => {
    handleRequest(request, response).catch((error) => {
        if (response.headersSent) {
            response.destroy(error);
            return;
        }
        const statusCode = error instanceof HttpError ? error.statusCode : 500;
        if (statusCode === 500) console.error(error);
        sendJson(response, statusCode, {
            error: statusCode === 500 ? "Terjadi kesalahan pada server." : error.message
        });
    });
});

server.listen(port, "0.0.0.0", () => {
    console.log(`Daffa Hosting berjalan di port: ${port}`);
});

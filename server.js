import http from "node:http";

import fs from "node:fs";

import path from "node:path";

import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));

const port = Number(process.env.PORT || 4173);

const mime = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml; charset=utf-8",
    ".png": "image/png"
};

function emptyGraph() {
    return {
        summary: {
            nodes: 0,
            relations: 0,
            edges: 0,
            mentionRows: 0,
            resolvedMentionRows: 0,
            fullNodes: 0,
            fullRelations: 0,
            fullEdges: 0,
            updatedAt: null
        },
        nodes: [],
        edges: [],
        categories: [],
        relationKinds: [],
        adminGroups: []
    };
}

function sendJson(res, payload, status = 200) {
    res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
    });
    res.end(JSON.stringify(payload));
}

function sendStatic(res, filePath) {
    const ext = path.extname(filePath).toLowerCase();
    const contentType = mime[ext] || "application/octet-stream";
    fs.readFile(filePath, (error, data) => {
        if (error) {
            res.writeHead(404, {
                "Content-Type": "text/plain; charset=utf-8"
            });
            res.end("Not found");
            return;
        }
        res.writeHead(200, {
            "Content-Type": contentType,
            "Cache-Control": ext === ".html" ? "no-store" : "public, max-age=3600"
        });
        res.end(data);
    });
}

const server = http.createServer((req, res) => {
    const url = new URL(req.url || "/", "https://example.invalid");
    if (url.pathname === "/" || url.pathname === "/collab-canvas") {
        sendStatic(res, path.join(root, "youtube-collab-canvas.html"));
        return;
    }
    if (url.pathname === "/api/youtube-collab-graph") {
        sendJson(res, emptyGraph());
        return;
    }
    if (url.pathname === "/api/youtube-collab-examples") {
        sendJson(res, {
            relationId: url.searchParams.get("relationId") || "",
            examples: []
        });
        return;
    }
    const vendorFiles = {
        "/vendor/d3.v7.min.js": "node_modules/d3/dist/d3.min.js",
        "/vendor/3d-force-graph.min.js": "node_modules/3d-force-graph/dist/3d-force-graph.min.js",
        "/vendor/three.module.js": "node_modules/three/build/three.module.js",
        "/vendor/three.core.js": "node_modules/three/build/three.core.js"
    };
    if (Object.hasOwn(vendorFiles, url.pathname)) {
        sendStatic(res, path.join(root, vendorFiles[url.pathname]));
        return;
    }
    const safePath = path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, "");
    if (safePath.split(/[/\\]+/).some(part => part === "node_modules" || part.startsWith("."))) {
        res.writeHead(404);
        res.end("Not found");
        return;
    }
    const filePath = path.join(root, safePath);
    if (!filePath.startsWith(root) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404, {
            "Content-Type": "text/plain; charset=utf-8"
        });
        res.end("Not found");
        return;
    }
    sendStatic(res, filePath);
});

server.listen(port, () => {
    console.log("SciTopus collab graph shell ready");
});

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

export interface ChunkMetrics {
    name: string;
    rawBytes: number;
    gzipBytes: number;
}

export interface BundleReport {
    assetsDir: string;
    totalJsRawBytes: number;
    totalJsGzipBytes: number;
    jsChunkCount: number;
    totalCssRawBytes: number;
    totalCssGzipBytes: number;
    cssChunkCount: number;
    topJsChunks: ChunkMetrics[];
    entryChunk: ChunkMetrics | null;
    roomRouteChunks: ChunkMetrics[];
    roomRouteSplit: boolean;
}

export interface MeasureBundleOptions {
    skipBuild?: boolean;
}

const pnpmCommand = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

function runViteBuild(wwwDir: string): void {
    const result = spawnSync(pnpmCommand, ["exec", "vite", "build"], {
        cwd: wwwDir,
        encoding: "utf8",
        stdio: "pipe",
        shell: process.platform === "win32",
    });

    if (result.status !== 0) {
        const details = [result.stdout, result.stderr]
            .filter(Boolean)
            .join("\n")
            .trim();
        throw new Error(
            `vite build failed in ${wwwDir} (exit ${result.status ?? "unknown"}):\n${details}`,
        );
    }
}

function resolveAssetsDir(wwwDir: string): { distDir: string; assetsDir: string } {
    const candidates = [
        {
            distDir: path.join(wwwDir, "dist"),
            assetsDir: path.join(wwwDir, "dist", "assets"),
        },
        {
            distDir: path.join(wwwDir, "dist", "client"),
            assetsDir: path.join(wwwDir, "dist", "client", "assets"),
        },
    ];

    for (const candidate of candidates) {
        if (fs.existsSync(candidate.assetsDir)) {
            return candidate;
        }
    }

    throw new Error(
        `Could not find Vite assets directory in ${wwwDir} (checked dist/assets and dist/client/assets)`,
    );
}

function walkFiles(dir: string, baseDir: string = dir): string[] {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const files: string[] = [];

    for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            files.push(...walkFiles(fullPath, baseDir));
        } else if (entry.isFile()) {
            files.push(path.relative(baseDir, fullPath).split(path.sep).join("/"));
        }
    }

    return files;
}

function findEntryChunkName(distDir: string, jsChunks: ChunkMetrics[]): string | null {
    const indexHtmlPath = path.join(distDir, "index.html");
    if (fs.existsSync(indexHtmlPath)) {
        const html = fs.readFileSync(indexHtmlPath, "utf8");
        const match = html.match(
            /<script\b[^>]*type=["']module["'][^>]*src=["']\/?assets\/([^"']+\.js)["']/i,
        );
        if (match?.[1]) {
            return match[1];
        }
    }

    const fallback = jsChunks.find((chunk) => /^index-[^/]+\.js$/.test(chunk.name));
    return fallback?.name ?? null;
}

function isRoomRouteChunk(name: string): boolean {
    const base = path.basename(name);
    return (
        /^_?\$?roomId[-.]/i.test(base) ||
        /^room[._-]\$?roomId[-.]/i.test(base)
    );
}

export async function measureBundle(
    wwwDir: string,
    options: MeasureBundleOptions = {},
): Promise<BundleReport> {
    const resolvedWwwDir = path.resolve(wwwDir);

    if (!options.skipBuild) {
        runViteBuild(resolvedWwwDir);
    }

    const { distDir, assetsDir } = resolveAssetsDir(resolvedWwwDir);
    const relativeFiles = walkFiles(assetsDir);

    const jsChunks: ChunkMetrics[] = [];
    const cssChunks: ChunkMetrics[] = [];

    for (const relFile of relativeFiles) {
        const fullPath = path.join(assetsDir, relFile);
        if (relFile.endsWith(".js") || relFile.endsWith(".mjs")) {
            const raw = fs.readFileSync(fullPath);
            const gzip = zlib.gzipSync(raw);
            jsChunks.push({
                name: relFile,
                rawBytes: raw.byteLength,
                gzipBytes: gzip.byteLength,
            });
        } else if (relFile.endsWith(".css")) {
            const raw = fs.readFileSync(fullPath);
            const gzip = zlib.gzipSync(raw);
            cssChunks.push({
                name: relFile,
                rawBytes: raw.byteLength,
                gzipBytes: gzip.byteLength,
            });
        }
    }

    jsChunks.sort((a, b) => b.rawBytes - a.rawBytes);
    cssChunks.sort((a, b) => b.rawBytes - a.rawBytes);

    const totalJsRawBytes = jsChunks.reduce((sum, c) => sum + c.rawBytes, 0);
    const totalJsGzipBytes = jsChunks.reduce((sum, c) => sum + c.gzipBytes, 0);
    const totalCssRawBytes = cssChunks.reduce((sum, c) => sum + c.rawBytes, 0);
    const totalCssGzipBytes = cssChunks.reduce((sum, c) => sum + c.gzipBytes, 0);

    const entryChunkName = findEntryChunkName(distDir, jsChunks);
    const entryChunk =
        (entryChunkName
            ? jsChunks.find((chunk) => chunk.name === entryChunkName)
            : null) ?? null;

    const roomRouteChunks = jsChunks.filter((chunk) =>
        isRoomRouteChunk(chunk.name),
    );

    return {
        assetsDir: path.relative(resolvedWwwDir, assetsDir).split(path.sep).join("/"),
        totalJsRawBytes,
        totalJsGzipBytes,
        jsChunkCount: jsChunks.length,
        totalCssRawBytes,
        totalCssGzipBytes,
        cssChunkCount: cssChunks.length,
        topJsChunks: jsChunks.slice(0, 5),
        entryChunk,
        roomRouteChunks,
        roomRouteSplit: roomRouteChunks.length > 0,
    };
}

function isMainModule(): boolean {
    const entry = process.argv[1];
    if (!entry) return false;
    return path.resolve(entry) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
    const args = process.argv.slice(2);
    const skipBuild = args.includes("--no-build") || args.includes("--skip-build");
    const wwwDir = path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        "..",
    );

    measureBundle(wwwDir, { skipBuild })
        .then((report) => {
            console.log(JSON.stringify(report, null, 2));
        })
        .catch((error: unknown) => {
            console.error(error instanceof Error ? error.message : String(error));
            process.exit(1);
        });
}

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { measureBundle, type BundleReport } from "./measure-bundle";

type Stage = "do" | "micro" | "bundle";

interface DoScenarioCounters {
    sqlExecs: number;
    sqlReads: number;
    sqlWrites: number;
    sqlBytesWritten: number;
    alarmGets: number;
    alarmSets: number;
    alarmDeletes: number;
    playerWsFrames: number;
    playerWsBytes: number;
    displayWsFrames: number;
    displayWsBytes: number;
    attachmentWrites: number;
}

interface DoScenarioLatency {
    p50Ms: number;
    p95Ms: number;
    meanMs: number;
}

export interface ScenarioResult {
    name: string;
    counters: DoScenarioCounters;
    latency: DoScenarioLatency;
}

export interface MicroBenchResult {
    name: string;
    suite: string;
    task: string;
    hz: number;
    mean: number;
    p75: number;
    p99: number;
}

export interface BenchMetadata {
    timestamp: string;
    gitSha: string;
    nodeVersion: string;
}

export interface BenchReport {
    metadata: BenchMetadata;
    doScenarios?: ScenarioResult[];
    micro?: MicroBenchResult[];
    bundle?: BundleReport;
}

interface CliOptions {
    saveName: string | null;
    compareTarget: string | null;
    stages: Set<Stage>;
    skipBuild: boolean;
}

interface VitestJsonReport {
    testResults?: Array<{
        assertionResults?: Array<{
            ancestorTitles?: string[];
            title?: string;
            benchmarks?: Array<{
                name?: string;
                tasks?: Array<{
                    name?: string;
                    latency?: {
                        mean?: number;
                        p75?: number;
                        p99?: number;
                    };
                    throughput?: {
                        mean?: number;
                    };
                }>;
            }>;
        }>;
    }>;
}

const ALL_STAGES: readonly Stage[] = ["do", "micro", "bundle"];
const COUNTER_KEYS: readonly (keyof DoScenarioCounters)[] = [
    "sqlExecs",
    "sqlWrites",
    "sqlBytesWritten",
    "alarmSets",
    "playerWsFrames",
    "displayWsFrames",
    "attachmentWrites",
];
const LATENCY_KEYS: readonly (keyof DoScenarioLatency)[] = [
    "p50Ms",
    "p95Ms",
    "meanMs",
];

const pnpmCommand = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const wwwDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
);
const perfDir = path.join(wwwDir, ".perf");

function parseCliArgs(argv: string[]): CliOptions {
    let saveName: string | null = null;
    let compareTarget: string | null = null;
    let stages = new Set<Stage>(ALL_STAGES);
    let skipBuild = false;

    for (let i = 0; i < argv.length; i += 1) {
        const arg = argv[i]!;
        if (arg === "--") {
            continue;
        }
        if (arg === "--skip-build" || arg === "--no-build") {
            skipBuild = true;
            continue;
        }
        if (arg === "--save" || arg.startsWith("--save=")) {
            const value =
                arg === "--save" ? argv[++i] : arg.slice("--save=".length);
            if (!value) {
                throw new Error("--save requires a name argument");
            }
            saveName = value;
            continue;
        }
        if (arg === "--compare" || arg.startsWith("--compare=")) {
            const value =
                arg === "--compare"
                    ? argv[++i]
                    : arg.slice("--compare=".length);
            if (!value) {
                throw new Error("--compare requires a path or baseline name");
            }
            compareTarget = value;
            continue;
        }
        if (arg === "--only" || arg.startsWith("--only=")) {
            const value =
                arg === "--only" ? argv[++i] : arg.slice("--only=".length);
            if (!value) {
                throw new Error("--only requires a comma-separated list of do,micro,bundle");
            }
            const parsed = new Set<Stage>();
            for (const part of value.split(",").map((s) => s.trim()).filter(Boolean)) {
                if (part !== "do" && part !== "micro" && part !== "bundle") {
                    throw new Error(
                        `Unknown stage "${part}" in --only (expected do, micro, bundle)`,
                    );
                }
                parsed.add(part);
            }
            if (parsed.size === 0) {
                throw new Error("--only requires at least one stage");
            }
            stages = parsed;
            continue;
        }
        if (arg === "--help" || arg === "-h") {
            console.log(
                [
                    "Usage: node --import tsx scripts/bench.ts [options]",
                    "",
                    "Options:",
                    "  --save <name>             Save JSON report to packages/www/.perf/<name>.json",
                    "  --compare <path-or-name>  Compare current run against a saved baseline",
                    "  --only <do,micro,bundle>  Run only the specified comma-separated stages",
                    "  --skip-build              Reuse existing dist/ for bundle measurement",
                ].join("\n"),
            );
            process.exit(0);
        }
        throw new Error(`Unknown option: ${arg}`);
    }

    return { saveName, compareTarget, stages, skipBuild };
}

function getGitSha(): string {
    const result = spawnSync("git", ["rev-parse", "--short", "HEAD"], {
        cwd: wwwDir,
        encoding: "utf8",
        stdio: "pipe",
    });
    if (result.status === 0 && result.stdout.trim()) {
        return result.stdout.trim();
    }
    return "unknown";
}

function toNumber(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function normalizeScenario(raw: Record<string, unknown>): ScenarioResult {
    const countersObj =
        raw.counters && typeof raw.counters === "object"
            ? (raw.counters as Record<string, unknown>)
            : raw;
    const latencyObj =
        raw.latency && typeof raw.latency === "object"
            ? (raw.latency as Record<string, unknown>)
            : raw;

    return {
        name: String(raw.name ?? "unnamed"),
        counters: {
            sqlExecs: toNumber(countersObj.sqlExecs),
            sqlReads: toNumber(countersObj.sqlReads),
            sqlWrites: toNumber(countersObj.sqlWrites),
            sqlBytesWritten: toNumber(countersObj.sqlBytesWritten),
            alarmGets: toNumber(countersObj.alarmGets),
            alarmSets: toNumber(countersObj.alarmSets),
            alarmDeletes: toNumber(countersObj.alarmDeletes),
            playerWsFrames: toNumber(countersObj.playerWsFrames),
            playerWsBytes: toNumber(countersObj.playerWsBytes),
            displayWsFrames: toNumber(countersObj.displayWsFrames),
            displayWsBytes: toNumber(countersObj.displayWsBytes),
            attachmentWrites: toNumber(countersObj.attachmentWrites),
        },
        latency: {
            p50Ms: toNumber(latencyObj.p50Ms),
            p95Ms: toNumber(latencyObj.p95Ms),
            meanMs: toNumber(latencyObj.meanMs),
        },
    };
}

function runDoPerfStage(): ScenarioResult[] {
    const result = spawnSync(
        pnpmCommand,
        ["exec", "vitest", "run", "--config", "vitest.perf.config.ts"],
        {
            cwd: wwwDir,
            encoding: "utf8",
            stdio: "pipe",
            shell: process.platform === "win32",
            maxBuffer: 32 * 1024 * 1024,
        },
    );

    const stdout = result.stdout ?? "";
    const stderr = result.stderr ?? "";

    if (result.status !== 0) {
        throw new Error(
            `DO perf suite failed (exit ${result.status ?? "unknown"}):\n${stdout}\n${stderr}`.trim(),
        );
    }

    const beginMarker = "__PERF_JSON_BEGIN__";
    const endMarker = "__PERF_JSON_END__";
    const beginIdx = stdout.indexOf(beginMarker);
    const endIdx = stdout.indexOf(endMarker, beginIdx + beginMarker.length);

    if (beginIdx === -1 || endIdx === -1) {
        throw new Error(
            `Could not find ${beginMarker}...${endMarker} block in DO perf stdout`,
        );
    }

    const jsonText = stdout
        .slice(beginIdx + beginMarker.length, endIdx)
        .trim();
    const parsed = JSON.parse(jsonText) as {
        scenarios?: Record<string, unknown>[];
    };

    if (!Array.isArray(parsed.scenarios)) {
        throw new Error("DO perf JSON block did not contain a scenarios array");
    }

    return parsed.scenarios.map(normalizeScenario);
}

function runMicroBenchStage(): MicroBenchResult[] {
    const tmpFile = path.join(
        os.tmpdir(),
        `party-vitest-bench-${process.pid}-${Date.now()}.json`,
    );

    try {
        const result = spawnSync(
            pnpmCommand,
            [
                "exec",
                "vitest",
                "bench",
                "--config",
                "vitest.bench.config.ts",
                "--run",
                "--reporter=json",
                `--outputFile=${tmpFile}`,
            ],
            {
                cwd: wwwDir,
                encoding: "utf8",
                stdio: "pipe",
                shell: process.platform === "win32",
                maxBuffer: 32 * 1024 * 1024,
            },
        );

        if (result.status !== 0) {
            const details = [result.stdout, result.stderr]
                .filter(Boolean)
                .join("\n")
                .trim();
            throw new Error(
                `CPU microbenchmarks failed (exit ${result.status ?? "unknown"}):\n${details}`,
            );
        }

        if (!fs.existsSync(tmpFile)) {
            throw new Error(
                `Vitest bench did not write JSON output file at ${tmpFile}`,
            );
        }

        const raw = JSON.parse(
            fs.readFileSync(tmpFile, "utf8"),
        ) as VitestJsonReport;
        const results: MicroBenchResult[] = [];

        for (const fileResult of raw.testResults ?? []) {
            for (const assertion of fileResult.assertionResults ?? []) {
                const suite =
                    assertion.ancestorTitles && assertion.ancestorTitles.length > 0
                        ? assertion.ancestorTitles.join(" > ")
                        : (assertion.title ?? "default");
                for (const benchmark of assertion.benchmarks ?? []) {
                    for (const task of benchmark.tasks ?? []) {
                        const taskName = task.name ?? "unnamed";
                        results.push({
                            name: `${suite} :: ${taskName}`,
                            suite,
                            task: taskName,
                            hz: toNumber(task.throughput?.mean),
                            mean: toNumber(task.latency?.mean),
                            p75: toNumber(task.latency?.p75),
                            p99: toNumber(task.latency?.p99),
                        });
                    }
                }
            }
        }

        return results;
    } finally {
        if (fs.existsSync(tmpFile)) {
            fs.unlinkSync(tmpFile);
        }
    }
}

function resolveBaselinePath(target: string): string {
    if (fs.existsSync(target)) {
        return path.resolve(target);
    }

    const withExt = target.endsWith(".json") ? target : `${target}.json`;
    const inPerfDir = path.join(perfDir, withExt);
    if (fs.existsSync(inPerfDir)) {
        return inPerfDir;
    }

    throw new Error(
        `Baseline report not found at "${target}" or "${inPerfDir}"`,
    );
}

function formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    return `${(bytes / 1024).toFixed(2)} KiB (${bytes.toLocaleString("en-US")} B)`;
}

function formatHz(hz: number): string {
    return `${Math.round(hz).toLocaleString("en-US")} ops/s`;
}

function formatMs(ms: number): string {
    return `${ms.toFixed(4)} ms`;
}

function formatDeltaPct(before: number, after: number): string {
    if (before === 0) {
        return after === 0 ? "0.0%" : "n/a";
    }
    const pct = ((after - before) / before) * 100;
    const sign = pct > 0 ? "+" : "";
    return `${sign}${pct.toFixed(1)}%`;
}

function printTable(headers: string[], rows: string[][]): void {
    const widths = headers.map((header, col) =>
        Math.max(
            header.length,
            ...rows.map((row) => (row[col] ?? "").length),
        ),
    );
    const renderRow = (row: string[]) =>
        row
            .map((cell, col) =>
                col === 0
                    ? cell.padEnd(widths[col]!)
                    : cell.padStart(widths[col]!),
            )
            .join("  ");

    console.log(renderRow(headers));
    console.log(widths.map((w) => "-".repeat(w)).join("  "));
    for (const row of rows) {
        console.log(renderRow(row));
    }
}

function printSummary(report: BenchReport): void {
    console.log(
        `=== Perf Benchmark Report (${report.metadata.gitSha} | node ${report.metadata.nodeVersion} | ${report.metadata.timestamp}) ===`,
    );

    if (report.doScenarios) {
        console.log("\n[DO Scenarios]");
        const rows = report.doScenarios.map((scenario) => [
            scenario.name,
            String(scenario.counters.sqlExecs),
            String(scenario.counters.sqlWrites),
            String(scenario.counters.sqlBytesWritten),
            String(scenario.counters.alarmSets),
            String(scenario.counters.playerWsFrames),
            String(scenario.counters.displayWsFrames),
            String(scenario.counters.attachmentWrites),
            formatMs(scenario.latency.p50Ms),
            formatMs(scenario.latency.p95Ms),
            formatMs(scenario.latency.meanMs),
        ]);
        printTable(
            [
                "Scenario",
                "sqlExecs",
                "sqlWrites",
                "sqlBytes",
                "alarms",
                "playerWs",
                "displayWs",
                "attachW",
                "p50",
                "p95",
                "mean",
            ],
            rows,
        );
    }

    if (report.micro) {
        console.log("\n[CPU Microbenchmarks]");
        const rows = report.micro.map((item) => [
            item.name,
            formatHz(item.hz),
            formatMs(item.mean),
            formatMs(item.p75),
            formatMs(item.p99),
        ]);
        printTable(["Benchmark", "hz", "mean", "p75", "p99"], rows);
    }

    if (report.bundle) {
        const b = report.bundle;
        console.log("\n[Client Bundle]");
        console.log(
            `Total JS  (${b.jsChunkCount} chunks): raw ${formatBytes(b.totalJsRawBytes)} | gzip ${formatBytes(b.totalJsGzipBytes)}`,
        );
        console.log(
            `Total CSS (${b.cssChunkCount} chunks): raw ${formatBytes(b.totalCssRawBytes)} | gzip ${formatBytes(b.totalCssGzipBytes)}`,
        );
        if (b.entryChunk) {
            console.log(
                `Entry chunk: ${b.entryChunk.name} — raw ${formatBytes(b.entryChunk.rawBytes)} | gzip ${formatBytes(b.entryChunk.gzipBytes)}`,
            );
        }
        if (b.roomRouteSplit) {
            for (const chunk of b.roomRouteChunks) {
                console.log(
                    `/room/$roomId chunk: ${chunk.name} — raw ${formatBytes(chunk.rawBytes)} | gzip ${formatBytes(chunk.gzipBytes)}`,
                );
            }
        } else {
            console.log("/room/$roomId chunk: bundled into main entry chunk");
        }
        console.log("\nTop 5 JS Chunks:");
        printTable(
            ["Chunk", "raw", "gzip"],
            b.topJsChunks.map((chunk) => [
                chunk.name,
                formatBytes(chunk.rawBytes),
                formatBytes(chunk.gzipBytes),
            ]),
        );
    }
}

function printComparison(baseline: BenchReport, current: BenchReport): void {
    console.log(
        `\n=== Comparison vs Baseline (${baseline.metadata.gitSha} -> ${current.metadata.gitSha}) ===`,
    );

    if (baseline.doScenarios && current.doScenarios) {
        console.log("\n[DO Scenarios Delta]");
        const baseMap = new Map(
            baseline.doScenarios.map((s) => [s.name, s] as const),
        );
        const rows: string[][] = [];
        for (const curr of current.doScenarios) {
            const base = baseMap.get(curr.name);
            if (!base) continue;
            for (const key of COUNTER_KEYS) {
                const before = base.counters[key];
                const after = curr.counters[key];
                rows.push([
                    `${curr.name} :: ${key}`,
                    String(before),
                    String(after),
                    formatDeltaPct(before, after),
                ]);
            }
            for (const key of LATENCY_KEYS) {
                const before = base.latency[key];
                const after = curr.latency[key];
                rows.push([
                    `${curr.name} :: ${key}`,
                    formatMs(before),
                    formatMs(after),
                    formatDeltaPct(before, after),
                ]);
            }
        }
        if (rows.length > 0) {
            printTable(["Metric", "before", "after", "delta %"], rows);
        }
    }

    if (baseline.micro && current.micro) {
        console.log("\n[CPU Microbenchmarks Delta]");
        const baseMap = new Map(
            baseline.micro.map((m) => [m.name, m] as const),
        );
        const rows: string[][] = [];
        for (const curr of current.micro) {
            const base = baseMap.get(curr.name);
            if (!base) continue;
            rows.push([
                `${curr.name} (hz)`,
                formatHz(base.hz),
                formatHz(curr.hz),
                formatDeltaPct(base.hz, curr.hz),
            ]);
            rows.push([
                `${curr.name} (mean)`,
                formatMs(base.mean),
                formatMs(curr.mean),
                formatDeltaPct(base.mean, curr.mean),
            ]);
        }
        if (rows.length > 0) {
            printTable(["Benchmark", "before", "after", "delta %"], rows);
        }
    }

    if (baseline.bundle && current.bundle) {
        console.log("\n[Client Bundle Delta]");
        const b = baseline.bundle;
        const c = current.bundle;
        const rows: string[][] = [
            [
                "totalJsRawBytes",
                formatBytes(b.totalJsRawBytes),
                formatBytes(c.totalJsRawBytes),
                formatDeltaPct(b.totalJsRawBytes, c.totalJsRawBytes),
            ],
            [
                "totalJsGzipBytes",
                formatBytes(b.totalJsGzipBytes),
                formatBytes(c.totalJsGzipBytes),
                formatDeltaPct(b.totalJsGzipBytes, c.totalJsGzipBytes),
            ],
            [
                "totalCssRawBytes",
                formatBytes(b.totalCssRawBytes),
                formatBytes(c.totalCssRawBytes),
                formatDeltaPct(b.totalCssRawBytes, c.totalCssRawBytes),
            ],
            [
                "totalCssGzipBytes",
                formatBytes(b.totalCssGzipBytes),
                formatBytes(c.totalCssGzipBytes),
                formatDeltaPct(b.totalCssGzipBytes, c.totalCssGzipBytes),
            ],
        ];
        if (b.entryChunk && c.entryChunk) {
            rows.push([
                "entryChunk raw",
                formatBytes(b.entryChunk.rawBytes),
                formatBytes(c.entryChunk.rawBytes),
                formatDeltaPct(b.entryChunk.rawBytes, c.entryChunk.rawBytes),
            ]);
            rows.push([
                "entryChunk gzip",
                formatBytes(b.entryChunk.gzipBytes),
                formatBytes(c.entryChunk.gzipBytes),
                formatDeltaPct(b.entryChunk.gzipBytes, c.entryChunk.gzipBytes),
            ]);
        }
        const bRoomRaw = b.roomRouteChunks.reduce((s, x) => s + x.rawBytes, 0);
        const cRoomRaw = c.roomRouteChunks.reduce((s, x) => s + x.rawBytes, 0);
        const bRoomGzip = b.roomRouteChunks.reduce((s, x) => s + x.gzipBytes, 0);
        const cRoomGzip = c.roomRouteChunks.reduce((s, x) => s + x.gzipBytes, 0);
        if (bRoomRaw > 0 || cRoomRaw > 0) {
            rows.push([
                "/room/$roomId raw",
                formatBytes(bRoomRaw),
                formatBytes(cRoomRaw),
                formatDeltaPct(bRoomRaw, cRoomRaw),
            ]);
            rows.push([
                "/room/$roomId gzip",
                formatBytes(bRoomGzip),
                formatBytes(cRoomGzip),
                formatDeltaPct(bRoomGzip, cRoomGzip),
            ]);
        }
        printTable(["Asset Metric", "before", "after", "delta %"], rows);
    }
}

async function main(): Promise<void> {
    const options = parseCliArgs(process.argv.slice(2));

    const report: BenchReport = {
        metadata: {
            timestamp: new Date().toISOString(),
            gitSha: getGitSha(),
            nodeVersion: process.version,
        },
    };

    if (options.stages.has("do")) {
        report.doScenarios = runDoPerfStage();
    }

    if (options.stages.has("micro")) {
        report.micro = runMicroBenchStage();
    }

    if (options.stages.has("bundle")) {
        report.bundle = await measureBundle(wwwDir, {
            skipBuild: options.skipBuild,
        });
    }

    printSummary(report);

    if (options.compareTarget) {
        const baselinePath = resolveBaselinePath(options.compareTarget);
        const baseline = JSON.parse(
            fs.readFileSync(baselinePath, "utf8"),
        ) as BenchReport;
        printComparison(baseline, report);
    }

    if (options.saveName) {
        fs.mkdirSync(perfDir, { recursive: true });
        const fileName = options.saveName.endsWith(".json")
            ? options.saveName
            : `${options.saveName}.json`;
        const savePath = path.join(perfDir, fileName);
        fs.writeFileSync(savePath, JSON.stringify(report, null, 2) + "\n", "utf8");
        console.log(`\nSaved benchmark report to ${savePath}`);
    }
}

main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
});

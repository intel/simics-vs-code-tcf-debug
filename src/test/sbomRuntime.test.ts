import { spawnSync } from "child_process";
import * as fs from "fs";
import assert from "node:assert/strict";
import { test } from "node:test";
import * as os from "os";
import * as path from "path";

const script = path.resolve("scripts/sbom-runtime.mjs");

function runFilter(lock: unknown, sbom: unknown) {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "simics-target-debug-sbom-test-"));
    fs.writeFileSync(path.join(cwd, "package-lock.json"), JSON.stringify(lock));
    try {
        return spawnSync(process.execPath, [script], {
            cwd,
            encoding: "utf8",
            input: JSON.stringify(sbom),
        });
    } finally {
        fs.rmSync(cwd, { recursive: true, force: true });
    }
}

function packageInfo(name: string, version: string, spdxId: string) {
    return { name, versionInfo: version, SPDXID: spdxId };
}

test("SBOM filter keeps lockfile runtime packages and their relationships", () => {
    const rootId = "SPDXRef-Root";
    const runtimeId = "SPDXRef-Package-runtime";
    const debugprotocolId = "SPDXRef-Package-debugprotocol";
    const debugadapterId = "SPDXRef-Package-debugadapter";
    const devId = "SPDXRef-Package-build-tool";
    const sbom = {
        SPDXID: "SPDXRef-DOCUMENT",
        packages: [
            packageInfo("extension", "1.0.0", rootId),
            packageInfo("runtime", "1.0.0", runtimeId),
            packageInfo("@vscode/debugprotocol", "1.0.0", debugprotocolId),
            packageInfo("@vscode/debugadapter", "1.0.0", debugadapterId),
            packageInfo("build-tool", "1.0.0", devId),
        ],
        relationships: [
            { spdxElementId: "SPDXRef-DOCUMENT", relatedSpdxElement: rootId, relationshipType: "DESCRIBES" },
            { spdxElementId: runtimeId, relatedSpdxElement: rootId, relationshipType: "DEPENDENCY_OF" },
            { spdxElementId: debugprotocolId, relatedSpdxElement: rootId, relationshipType: "DEV_DEPENDENCY_OF" },
            { spdxElementId: debugprotocolId, relatedSpdxElement: debugadapterId, relationshipType: "DEPENDENCY_OF" },
            { spdxElementId: devId, relatedSpdxElement: rootId, relationshipType: "DEV_DEPENDENCY_OF" },
        ],
    };
    const lock = {
        packages: {
            "": { name: "extension", version: "1.0.0" },
            "node_modules/runtime": { name: "runtime", version: "1.0.0" },
            "node_modules/@vscode/debugprotocol": {
                name: "@vscode/debugprotocol",
                version: "1.0.0",
            },
            "node_modules/@vscode/debugadapter": {
                name: "@vscode/debugadapter",
                version: "1.0.0",
            },
            "node_modules/build-tool": { name: "build-tool", version: "1.0.0", dev: true },
        },
    };

    const result = runFilter(lock, sbom);

    assert.equal(result.status, 0, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.deepEqual(
        output.packages.map((p: { name: string }) => p.name),
        ["extension", "runtime", "@vscode/debugprotocol", "@vscode/debugadapter"],
    );
    assert.ok(
        output.relationships.some(
            (r: { spdxElementId: string; relatedSpdxElement: string; relationshipType: string }) =>
                r.spdxElementId === debugprotocolId &&
                r.relatedSpdxElement === debugadapterId &&
                r.relationshipType === "DEPENDENCY_OF",
        ),
    );
    assert.ok(
        output.relationships.every(
            (r: { spdxElementId: string; relatedSpdxElement: string }) =>
                r.spdxElementId !== devId && r.relatedSpdxElement !== devId,
        ),
    );
    const packageIds = new Set([output.SPDXID, ...output.packages.map((p: { SPDXID: string }) => p.SPDXID)]);
    assert.ok(
        output.relationships.every(
            (r: { spdxElementId: string; relatedSpdxElement: string }) =>
                packageIds.has(r.spdxElementId) && packageIds.has(r.relatedSpdxElement),
        ),
    );
});

test("SBOM filter reports runtime packages missing from the SBOM", () => {
    const lock = {
        packages: {
            "": { name: "extension", version: "1.0.0" },
            "node_modules/runtime": { name: "runtime", version: "1.0.0" },
        },
    };
    const sbom = {
        SPDXID: "SPDXRef-DOCUMENT",
        packages: [packageInfo("extension", "1.0.0", "SPDXRef-Root")],
        relationships: [],
    };

    const result = runFilter(lock, sbom);

    assert.equal(result.status, 1);
    assert.match(result.stderr, /runtime@1\.0\.0/);
    assert.equal(result.stdout, "");
});

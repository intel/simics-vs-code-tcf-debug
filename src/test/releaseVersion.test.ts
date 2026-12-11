import assert from "node:assert/strict";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { ReleaseBump } from "../scripts/release-version.mts";

const script = "src/scripts/release-version.mts";

type MarketplaceVersions = { versions: readonly { version: string }[] };

const marketplaceVersions: MarketplaceVersions = {
    versions: [
        { version: "0.7.2" },
        { version: "0.7.12" },
        { version: "0.7.9" },
        { version: "0.70.99" },
        { version: "1.7.50" },
    ],
};

function runVersionScript(current: string, bump: string, marketplaceInput?: string): SpawnSyncReturns<string> {
    const args = [script, current, bump];
    if (marketplaceInput !== undefined) {
        args.push("-");
    }

    const result = spawnSync(process.execPath, args, { encoding: "utf8", input: marketplaceInput });
    assert.ifError(result.error);
    return result;
}

function getNextVersion(current: string, bump: ReleaseBump): string {
    let marketplaceInput: string | undefined;
    if (bump === "pre-release") {
        marketplaceInput = JSON.stringify(marketplaceVersions);
    }

    const result = runVersionScript(current, bump, marketplaceInput);
    assert.equal(result.status, 0, `Failed to get next version: ${result.stderr}`);
    return result.stdout.trim();
}

test("Next version", () => {
    test("stable versions use even minor versions", () => {
        assert.equal(getNextVersion("0.6.0", "stable-patch"), "0.6.1");
        assert.equal(getNextVersion("0.6.1", "stable-minor"), "0.8.0");
        assert.equal(getNextVersion("0.6.1", "stable-major"), "1.0.0");
    });

    test("pre-releases use the highest Marketplace patch in the next odd minor", () => {
        assert.equal(getNextVersion("0.6.0", "pre-release"), "0.7.13");
        assert.equal(getNextVersion("0.8.0", "pre-release"), "0.9.0");
    });
});

test("pre-releases reject an odd base", () => {
    const result = runVersionScript("0.5.0", "pre-release", JSON.stringify(marketplaceVersions));
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /even minor/);
});

test("pre-releases reject invalid Marketplace responses", () => {
    for (const marketPlaceInput of [{}, { versions: [null] }, { versions: [{ version: "0.7.invalid" }] }]) {
        const result = runVersionScript("0.6.0", "pre-release", JSON.stringify(marketPlaceInput));
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /Invalid Marketplace/);
    }
});

test("pre-releases require Marketplace versions input", () => {
    const args = [script, "0.6.0", "pre-release"];
    const result = spawnSync(process.execPath, args, { encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Marketplace versions file is required/);
});

test("Invalid inputs", () => {
    test("unknown bump choices fail with an explicit error", () => {
        const args = [script, "0.6.0", "pre_release"];
        const result = spawnSync(process.execPath, args, { encoding: "utf8" });
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /Invalid version bump: pre_release/);
    });

    test("the version in package.json has an even minor number (stable release)", () => {
        const packageJson = readFileSync("package.json", "utf8");
        const { version: currentVersion } = JSON.parse(packageJson);
        const minor = Number(currentVersion.split(".")[1]);
        const isEven = minor % 2 === 0;
        assert.ok(isEven, "The current package.json version's minor is not a stable (even) number");
    });
});

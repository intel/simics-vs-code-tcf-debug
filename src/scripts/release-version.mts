import { readFileSync } from "node:fs";

const releaseBumps = ["stable-patch", "stable-minor", "stable-major", "pre-release"] as const;
export type ReleaseBump = (typeof releaseBumps)[number];

function isReleaseBump(value: string | undefined): value is ReleaseBump {
    return releaseBumps.some((bump) => bump === value);
}

function hasVersion(value: unknown): value is { version: string } {
    return typeof value === "object" && value !== null && "version" in value && typeof value.version === "string";
}

function releaseVersion(current: string | undefined, bump: string | undefined, versionsFile?: string): string {
    if (current === undefined || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(current)) {
        throw new Error(`Invalid current version: ${current}`);
    }
    let [major, minor, patch] = current.split(".").map(Number);
    if (![major, minor, patch].every(Number.isSafeInteger)) {
        throw new Error(`Invalid current version: ${current}`);
    }
    if (!isReleaseBump(bump)) {
        throw new Error(`Invalid version bump: ${bump}`);
    }

    if (bump === "pre-release") {
        if (minor % 2 !== 0) {
            throw new Error("A stable release with an even minor version is required before a pre-release.");
        }
        if (versionsFile === undefined) {
            throw new Error("A Marketplace versions file is required for a pre-release.");
        }
        minor++;
        const response: unknown = JSON.parse(readFileSync(versionsFile === "-" ? 0 : versionsFile, "utf8"));
        if (
            typeof response !== "object" ||
            response === null ||
            !("versions" in response) ||
            !Array.isArray(response.versions) ||
            !response.versions.every(hasVersion)
        ) {
            throw new Error("Invalid Marketplace versions response");
        }
        const prefix = `${major}.${minor}.`;
        let latestPatch = -1;
        for (const { version } of response.versions) {
            if (!version.startsWith(prefix)) continue;
            const value = version.slice(prefix.length);
            if (!/^(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(Number(value))) {
                throw new Error(`Invalid Marketplace version: ${version}`);
            }
            latestPatch = Math.max(latestPatch, Number(value));
        }
        patch = latestPatch + 1;
    } else {
        switch (bump) {
            case "stable-major":
                major++;
                minor = 0;
                patch = 0;
                break;
            case "stable-minor":
                minor++;
                patch = 0;
                break;
            case "stable-patch":
                patch++;
                break;
        }
        if (minor % 2 !== 0) {
            minor++;
            patch = 0;
        }
    }

    if (![major, minor, patch].every(Number.isSafeInteger)) {
        throw new Error("Release version exceeds the safe integer range");
    }
    return `${major}.${minor}.${patch}`;
}

try {
    const [current, bump, versionsFile] = process.argv.slice(2);
    console.log(releaseVersion(current, bump, versionsFile));
} catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
}

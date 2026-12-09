// Reads an SPDX SBOM from `npm sbom` on stdin and prints only the run-time packages: the root and the packages
// that package-lock.json does not mark as dev. `npm sbom --omit=dev` cannot be used, as it also drops run-time
// packages that a dev dependency depends on (such as jsonc-parser through @vscode/vsce).
import { readFileSync } from "node:fs";

const key = (name, version) => `${name}@${version}`;

const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const runtime = new Set(
    Object.entries(lock.packages)
        .filter(([path, p]) => !p.link && (path === "" || !p.dev))
        .map(([path, p]) => key(p.name ?? path.replace(/^.*node_modules\//, ""), p.version)),
);

const sbom = JSON.parse(readFileSync(0, "utf8"));
sbom.packages = sbom.packages.filter((p) => runtime.has(key(p.name, p.versionInfo)));

const missing = runtime.difference(new Set(sbom.packages.map((p) => key(p.name, p.versionInfo))));
if (missing.size > 0) {
    console.error(`Run-time packages missing from the SBOM: ${[...missing].join(", ")}`);
    process.exit(1);
}

const ids = new Set([sbom.SPDXID, ...sbom.packages.map((p) => p.SPDXID)]);
sbom.relationships = sbom.relationships.filter((r) => ids.has(r.spdxElementId) && ids.has(r.relatedSpdxElement));
console.log(JSON.stringify(sbom, null, 2));

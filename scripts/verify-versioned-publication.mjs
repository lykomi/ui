import { readFile } from "node:fs/promises";
import { join } from "node:path";

const approved = (process.env.VERSIONED_PACKAGES ?? "").trim().split(/\s+/).filter(Boolean).sort();
if (approved.length === 0 || approved.length !== new Set(approved).size) {
  throw new Error("Supply the exact package@version list approved for publication.");
}

let input = "";
for await (const chunk of process.stdin) input += chunk;
const manifests = await Promise.all(
  JSON.parse(input).map(async ({ path }) =>
    JSON.parse(await readFile(join(path, "package.json"), "utf8")),
  ),
);
const candidates = manifests.filter((pkg) => !pkg.private);
const observed = await Promise.all(
  candidates.map(async ({ name, version, publishConfig }) => {
    if (
      !name ||
      !version ||
      (publishConfig?.registry && publishConfig.registry !== "https://registry.npmjs.org/")
    ) {
      throw new Error(`Unexpected npm publication metadata for ${name ?? "unnamed package"}.`);
    }
    const ref = `${name}@${version}`;
    const url = `https://registry.npmjs.org/${encodeURIComponent(name)}/${encodeURIComponent(version)}`;
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000) });
    if (response.status === 404) return ref;
    if (!response.ok) throw new Error(`Could not check ${ref} on npm (HTTP ${response.status}).`);
    const published = await response.json();
    if (published.name !== name || published.version !== version) {
      throw new Error(`npm returned unexpected publication metadata for ${ref}.`);
    }
    return null;
  }),
);
const unpublished = observed.filter(Boolean).sort();
if (JSON.stringify(unpublished) !== JSON.stringify(approved)) {
  throw new Error(
    `Unpublished versions differ from approval. npm is missing: ${unpublished.join(", ") || "none"}.`,
  );
}
console.log(`Verified unpublished versions: ${unpublished.join(", ")}`);

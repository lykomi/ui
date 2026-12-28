import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const registry = "https://registry.npmjs.org";
const sha = process.env.VERSIONED_SHA;
const approved = (process.env.VERSIONED_PACKAGES ?? "").trim().split(/\s+/).filter(Boolean);
const versionRef = /^(?:@lykomi\/[a-z0-9-]+|create-lykomi-app)@\d+\.\d+\.\d+$/;
if (
  process.env.GITHUB_ACTIONS !== "true" ||
  !/^[a-f0-9]{40}$/.test(sha ?? "") ||
  sha !== process.env.GITHUB_SHA ||
  approved.length === 0 ||
  approved.some((ref) => !versionRef.test(ref)) ||
  approved.length !== new Set(approved).size
) {
  throw new Error(
    "Run the official release workflow with an approved main SHA and exact stable versions.",
  );
}

function verifyMain() {
  const local = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const remote = execFileSync("git", ["ls-remote", "--exit-code", "origin", "refs/heads/main"], {
    encoding: "utf8",
  }).trim();
  if (local !== sha || remote !== `${sha}\trefs/heads/main`) {
    throw new Error(
      "Main moved or could not be verified. Dispatch against the newly reviewed main tip.",
    );
  }
}

async function isPublished(name, version) {
  const url = `${registry}/${encodeURIComponent(name)}/${encodeURIComponent(version)}`;
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (response.status === 404) return false;
  if (!response.ok)
    throw new Error(`Could not check ${name}@${version} on npm (HTTP ${response.status}).`);
  const published = await response.json();
  if (published.name !== name || published.version !== version) {
    throw new Error(`Unexpected npm metadata for ${name}@${version}.`);
  }
  return true;
}

verifyMain();
const workspace = JSON.parse(
  execFileSync("pnpm", ["--recursive", "list", "--depth", "-1", "--json"], { encoding: "utf8" }),
);
const packages = approved.map((ref) => {
  const pkg = workspace.find(({ name, version }) => `${name}@${version}` === ref);
  if (!pkg || pkg.private) throw new Error(`Expected a public workspace package matching ${ref}.`);
  return pkg;
});
const alreadyPublished = await Promise.all(
  packages.map(({ name, version }) => isPublished(name, version)),
);

const staging = mkdtempSync(join(tmpdir(), "ui-versioned-release-"));
try {
  const tarballs = [];
  for (const [index, { name, version, path }] of packages.entries()) {
    if (alreadyPublished[index]) {
      console.log(`Already published: ${name}@${version}`);
      continue;
    }
    const destination = mkdtempSync(join(staging, "tarball-"));
    execFileSync("pnpm", ["pack", "--pack-destination", destination], {
      cwd: path,
      stdio: "inherit",
    });
    const files = readdirSync(destination);
    if (files.length !== 1 || !files[0].endsWith(".tgz")) {
      throw new Error(`Expected one pnpm tarball for ${name}@${version}.`);
    }
    const tarball = join(destination, files[0]);
    const manifest = JSON.parse(
      execFileSync("tar", ["-xOf", tarball, "package/package.json"], { encoding: "utf8" }),
    );
    if (
      manifest.name !== name ||
      manifest.version !== version ||
      manifest.private ||
      manifest.publishConfig?.registry ||
      manifest.publishConfig?.tag ||
      manifest.publishConfig?.access !== "public"
    ) {
      throw new Error(`Unexpected tarball publication metadata for ${name}@${version}.`);
    }
    tarballs.push(tarball);
  }
  for (const tarball of tarballs) {
    verifyMain();
    execFileSync("npm", ["publish", tarball, "--access", "public", "--registry", registry], {
      stdio: "inherit",
    });
  }
} finally {
  rmSync(staging, { recursive: true, force: true });
}

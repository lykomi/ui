import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

const registry = "https://registry.npmjs.org";
const sha = process.env.VERSIONED_SHA;
const output = process.env.VERSIONED_ARTIFACTS;
const approved = (process.env.VERSIONED_PACKAGES ?? "").trim().split(/\s+/).filter(Boolean);
const versionRef = /^(?:@lykomi\/[a-z0-9-]+|create-lykomi-app)@\d+\.\d+\.\d+$/;
if (
  process.env.GITHUB_ACTIONS !== "true" ||
  process.env.GITHUB_REF !== "refs/heads/main" ||
  !/^[a-f0-9]{40}$/.test(sha ?? "") ||
  !output ||
  approved.length === 0 ||
  approved.some((ref) => !versionRef.test(ref)) ||
  approved.length !== new Set(approved).size
) {
  throw new Error(
    "Run the official release workflow with an approved source SHA and exact stable versions.",
  );
}

function command(program, args) {
  return execFileSync(program, args, { encoding: "utf8" }).trim();
}

function filename(ref) {
  return `${encodeURIComponent(ref)}.tgz`;
}

function manifest(tarball, path = "package/package.json") {
  return JSON.parse(command("tar", ["-xOf", tarball, path]));
}

function verifiedManifest(ref) {
  const tarball = join(output, filename(ref));
  const pkg = manifest(tarball);
  if (
    `${pkg.name}@${pkg.version}` !== ref ||
    pkg.private ||
    pkg.publishConfig?.registry ||
    pkg.publishConfig?.tag ||
    pkg.publishConfig?.access !== "public"
  ) {
    throw new Error(`Unexpected tarball publication metadata for ${ref}.`);
  }
  return pkg;
}

function pack() {
  if (command("git", ["rev-parse", "HEAD"]) !== sha) {
    throw new Error("The build checkout does not match the approved source.");
  }
  const workspace = JSON.parse(command("pnpm", ["--recursive", "list", "--depth", "-1", "--json"]));
  const packages = approved.map((ref) => {
    const pkg = workspace.find(({ name, version }) => `${name}@${version}` === ref);
    if (!pkg || pkg.private)
      throw new Error(`Expected a public workspace package matching ${ref}.`);
    const path = relative(process.cwd(), join(pkg.path, "package.json"));
    const previous = JSON.parse(command("git", ["show", `${sha}^1:${path}`]));
    if (previous.name !== pkg.name || previous.version === pkg.version) {
      throw new Error(`The approved commit did not assign the version for ${ref}.`);
    }
    return { ref, path: pkg.path };
  });
  mkdirSync(output);
  const staging = mkdtempSync(join(tmpdir(), "ui-versioned-release-"));
  try {
    for (const { ref, path } of packages) {
      const destination = mkdtempSync(join(staging, "tarball-"));
      execFileSync("pnpm", ["pack", "--pack-destination", destination], {
        cwd: path,
        stdio: "inherit",
      });
      const files = readdirSync(destination);
      if (files.length !== 1 || !files[0].endsWith(".tgz")) {
        throw new Error(`Expected one pnpm tarball for ${ref}.`);
      }
      copyFileSync(join(destination, files[0]), join(output, filename(ref)));
      verifiedManifest(ref);
    }
    writeFileSync(join(output, "source.txt"), sha);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

async function isPublished(ref) {
  const split = ref.lastIndexOf("@");
  const name = ref.slice(0, split);
  const version = ref.slice(split + 1);
  const url = `${registry}/${encodeURIComponent(name)}/${encodeURIComponent(version)}`;
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000) });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`Could not check ${ref} on npm (HTTP ${response.status}).`);
  const published = await response.json();
  if (published.name !== name || published.version !== version) {
    throw new Error(`Unexpected npm metadata for ${ref}.`);
  }
  return true;
}

function requiredVersions(pkg, ref) {
  const dependencies = [
    ...Object.entries(pkg.dependencies ?? {}),
    ...Object.entries(pkg.optionalDependencies ?? {}),
    ...Object.entries(pkg.peerDependencies ?? {}),
  ];
  if (pkg.name === "create-lykomi-app") {
    const tarball = join(output, filename(ref));
    const template = manifest(tarball, "package/template/package.json");
    dependencies.push(
      ...Object.entries(template.dependencies ?? {}),
      ...Object.entries(template.devDependencies ?? {}),
    );
    const presets = command("tar", ["-tf", tarball])
      .split("\n")
      .filter((entry) => /^package\/presets\/[^/]+\/manifest\.json$/.test(entry));
    for (const entry of presets) {
      dependencies.push(...Object.entries(manifest(tarball, entry).extraDependencies ?? {}));
    }
  }
  return dependencies.flatMap(([name, range]) => {
    if (!name.startsWith("@lykomi/")) return [];
    const key = `${name}@${range.replace(/^[~^]/, "")}`;
    if (!versionRef.test(key))
      throw new Error(`Cannot verify ${name} version range required by ${ref}.`);
    return [key];
  });
}

function verifyMain() {
  const head = process.env.GITHUB_SHA;
  const local = command("git", ["rev-parse", "HEAD"]);
  const remote = command("git", ["ls-remote", "--exit-code", "origin", "refs/heads/main"]);
  if (local !== head || remote !== `${head}\trefs/heads/main`) {
    throw new Error(
      "Main moved or could not be verified. Dispatch with the same approved source from current main.",
    );
  }
}

function verifyArtifacts() {
  verifyMain();
  if (readFileSync(join(output, "source.txt"), "utf8") !== sha) {
    throw new Error("The tarballs were not packed from the approved version assignment commit.");
  }
  const expected = [...approved.map(filename), "source.txt"].sort();
  if (JSON.stringify(readdirSync(output).sort()) !== JSON.stringify(expected)) {
    throw new Error("The downloaded artifact does not contain exactly the approved tarballs.");
  }
  return approved.map((ref) => ({
    ref,
    dependencies: requiredVersions(verifiedManifest(ref), ref),
  }));
}

async function publish() {
  const pending = verifyArtifacts();
  const released = await Promise.all(approved.map(isPublished));
  const available = new Set(approved.filter((_, index) => released[index]));
  const prerequisites = new Set(pending.flatMap(({ dependencies }) => dependencies));
  await Promise.all(
    [...prerequisites]
      .filter((ref) => !approved.includes(ref))
      .map(async (ref) => {
        if (!(await isPublished(ref)))
          throw new Error(`Required npm version is missing from approval: ${ref}.`);
        available.add(ref);
      }),
  );

  const remaining = pending.filter(({ ref }) => !available.has(ref));
  const ordered = [];
  while (remaining.length) {
    const index = remaining.findIndex(({ dependencies }) =>
      dependencies.every((ref) => available.has(ref)),
    );
    if (index < 0) throw new Error("The approved packages have an unresolved dependency cycle.");
    const [{ ref }] = remaining.splice(index, 1);
    ordered.push(ref);
    available.add(ref);
  }
  for (const ref of ordered) {
    verifyMain();
    execFileSync(
      "npm",
      [
        "publish",
        join(output, filename(ref)),
        "--ignore-scripts",
        "--access",
        "public",
        "--registry",
        registry,
      ],
      {
        stdio: "inherit",
      },
    );
  }
}

if (process.argv[2] === "pack") pack();
else if (process.argv[2] === "verify") verifyArtifacts();
else if (process.argv[2] === "publish") await publish();
else throw new Error("Specify pack, verify, or publish.");

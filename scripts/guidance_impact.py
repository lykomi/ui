"""Audit tracked guidance and report affected procedures for a Git change."""

import argparse
import json
import os
import re
import subprocess
from pathlib import Path
from urllib.parse import unquote

import guidance
import yaml

ROOT = guidance.ROOT


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT).decode()


def changes(base):
    if not base or not base.strip("0"):
        return set(git("ls-files", "-z").split("\0")) - {""}
    commit = git(
        "rev-parse", "--verify", "--end-of-options", base + "^{commit}"
    ).strip()
    return set(
        git("diff", "--name-only", "--no-renames", "-z", commit, "--").split("\0")
    ) - {""}


def audit(files, changed, root=ROOT):
    errors = []
    for required in ("AGENTS.md", "CLAUDE.md", "docs/README.md"):
        if required not in files:
            errors.append(f"{required}: missing entry point")
    for removed in sorted(changed - files):
        if Path(removed).name in {"AGENTS.md", "SKILL.md"}:
            folder = Path(removed).parent
            if any(Path(f).is_relative_to(folder) for f in files):
                errors.append(f"{removed}: guidance removed from a surviving scope")

    for name in sorted(files):
        path = root / name
        if name.startswith((".agents/skills/", ".claude/skills/")):
            if path.is_symlink():
                errors.append(f"{name}: skill source must be local")
                continue
            mirror = (".agents" if name.startswith(".claude/") else ".claude") + name[
                name.index("/") :
            ]
            if (
                mirror not in files
                or (root / mirror).is_symlink()
                or path.read_bytes() != (root / mirror).read_bytes()
            ):
                errors.append(f"{name}: synchronize {mirror}")
        if path.suffix != ".md":
            continue
        if not path.resolve().is_relative_to(root):
            errors.append(f"{name}: external document")
            continue
        source = path.read_text(encoding="utf-8")
        if not source.strip() and (
            name in changed or path.name in {"AGENTS.md", "CLAUDE.md", "SKILL.md"}
        ):
            errors.append(f"{name}: empty guidance")
        if path.name == "CLAUDE.md" and (
            source.splitlines()[:1] != ["@AGENTS.md"]
            or path.with_name("AGENTS.md").relative_to(root).as_posix() not in files
        ):
            errors.append(f"{name}: import adjacent AGENTS.md first")
        if path.name == "SKILL.md":
            header = re.match(r"^---\n(.*?)\n---(?:\n|$)", source, re.DOTALL)
            meta = yaml.safe_load(header[1]) if header else None
            if not isinstance(meta, dict) or any(
                not isinstance(meta.get(k), str) or not meta[k].strip()
                for k in ("name", "description")
            ):
                errors.append(f"{name}: skill needs name and description")
            elif (
                path.parent.parent.name == "skills" and meta["name"] != path.parent.name
            ):
                errors.append(f"{name}: skill directory differs from name")
        # Also check unchanged documents that refer to a removed target.
        prose = re.sub(r"(?ms)^```.*?^```[^\n]*|`[^`\n]*`", "", source)
        for link in re.findall(r"\[[^\]\n]*\]\(([^)#?\s]+)(?:[#?][^)]*)?\)", prose):
            if re.match(r"^(?:[\w+.-]+:|/)", link):
                continue
            target = Path(os.path.normpath(path.parent / unquote(link)))
            if not target.is_relative_to(root):
                continue
            rel = target.relative_to(root).as_posix()
            if (name in changed or rel in changed) and not target.exists():
                errors.append(f"{name}: missing {link}")
    return errors


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base")
    args = parser.parse_args()
    files = set(git("ls-files", "-z").split("\0")) - {""}
    delta = changes(args.base)
    report = guidance.lookup(guidance.catalog(), sorted(delta))
    report["skills"] = sorted(f for f in files if f.endswith("/SKILL.md"))
    report["changed"] = sorted(delta)
    report["review"] = {
        "instructions": report["instructions"],
        "procedures": sorted(
            {
                r["path"]
                for refs in report["tasks"].values()
                for r in refs
                if r["path"].endswith(".md")
            }
        ),
        "evals": sorted(
            {
                "deploy"
                if key == "infra"
                else key
                if key in {"admin", "deploy"}
                else "dev"
                for key in report["tasks"]
            }
        ),
    }
    # Shared guidance and unclassified changes require the full regression set.
    if (
        report["unmapped"]
        or not report["review"]["evals"]
        or any(Path(f).name in {"AGENTS.md", "CLAUDE.md", "SKILL.md"} for f in delta)
    ):
        report["review"]["evals"] = ["admin", "deploy", "dev"]
    report["errors"] = audit(files, delta)
    print(json.dumps(report, indent=2))
    if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(summary, "a") as out:
            print("## Guidance review", file=out)
            print(
                f"{len(delta)} paths changed · {len(report['skills'])} skills checked · {len(report['errors'])} errors",
                file=out,
            )
            print(
                "Agent evaluations to repeat: " + ", ".join(report["review"]["evals"]),
                file=out,
            )
            for task, refs in report["tasks"].items():
                print(
                    f"- **{task}** " + ", ".join("`" + r["path"] + "`" for r in refs),
                    file=out,
                )
            print(
                f"Review {len(report['unmapped'])} unmapped paths in the job log.",
                file=out,
            )
    if report["errors"]:
        raise SystemExit("\n".join(report["errors"]))


if __name__ == "__main__":
    main()

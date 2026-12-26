"""Look up repository procedures and check their local references offline."""

import argparse
import json
import re
import subprocess
from fnmatch import fnmatchcase
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def catalog(root=ROOT):
    source = root / "docs/README.md"
    tasks = {}
    for line in source.read_text(encoding="utf-8").splitlines():
        if not line.startswith("| `"):
            continue
        key, patterns, links = [part.strip() for part in line.strip("|").split("|")]
        key = key.strip("`")
        refs = []
        for title, link in re.findall(r"\[([^]]+)\]\(([^)]+)\)", links):
            path = (source.parent / link).resolve()
            if not path.is_file() or not path.is_relative_to(root):
                raise ValueError(f"{source}: missing or external reference {link}")
            refs.append({"title": title, "path": path.relative_to(root).as_posix()})
        masks = re.findall(r"`([^`]+)`", patterns)
        if key in tasks or not masks or len(refs) < 2:
            raise ValueError(f"{source}: check row {key}")
        tasks[key] = {"paths": masks, "references": refs}
    if not {"admin", "deploy", "dev"} <= tasks.keys():
        raise ValueError("Missing admin, deploy or dev procedure")
    if (root / "CLAUDE.md").read_text().splitlines()[:1] != ["@AGENTS.md"]:
        raise ValueError("CLAUDE.md must import AGENTS.md first")
    return tasks


def lookup(tasks, paths, root=ROOT):
    selected, unknown, instructions = set(), [], {"AGENTS.md"}
    for raw in paths:
        path = Path(raw)
        if (
            path.is_absolute()
            or ".." in path.parts
            or not (root / path).resolve().is_relative_to(root)
        ):
            raise ValueError(f"Expected repository-relative path: {raw}")
        for folder in path.parents:
            guide = folder / "AGENTS.md"
            if (root / guide).is_file():
                instructions.add(guide.as_posix())
        found = {
            key
            for key, task in tasks.items()
            if any(fnmatchcase(path.as_posix(), mask) for mask in task["paths"])
            or any(path.as_posix() == ref["path"] for ref in task["references"])
        }
        selected.update(found)
        if not found:
            unknown.append(raw)
    return {
        "instructions": sorted(instructions, key=lambda x: (x.count("/"), x)),
        "tasks": {
            key: task["references"] for key, task in tasks.items() if key in selected
        },
        "unmapped": unknown,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--paths", nargs="+")
    source.add_argument("--changed", metavar="BASE")
    source.add_argument("--check", action="store_true")
    parser.add_argument("task", nargs="?")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()
    tasks = catalog()
    if args.task and (
        args.task not in tasks or args.paths or args.changed or args.check
    ):
        parser.error("Choose one task: " + ", ".join(tasks))
    if args.check:
        tracked = (
            subprocess.check_output(["git", "ls-files", "-z"], cwd=ROOT)
            .decode()
            .split("\0")
        )
        for key, task in tasks.items():
            for mask in task["paths"]:
                if not any(fnmatchcase(p, mask) for p in tracked if p):
                    parser.error(f"{key}: no tracked file matches {mask}")
        print(f"Checked {len(tasks)} tasks")
        return
    if args.changed:
        base = subprocess.check_output(
            [
                "git",
                "rev-parse",
                "--verify",
                "--end-of-options",
                args.changed + "^{commit}",
            ],
            cwd=ROOT,
            text=True,
        ).strip()
        names = subprocess.check_output(
            [
                "git",
                "diff",
                "-z",
                "--merge-base",
                "--no-renames",
                "--name-only",
                base,
                "--",
            ],
            cwd=ROOT,
        )
        args.paths = [p for p in names.decode().split("\0") if p]
    result = lookup(tasks, args.paths or [])
    if args.paths is None:
        result["tasks"] = {
            k: v["references"]
            for k, v in tasks.items()
            if not args.task or k == args.task
        }
    if args.json:
        print(json.dumps(result))
        return
    print(" → ".join(result["instructions"]))
    for key, refs in result["tasks"].items():
        print(f"\n{key}")
        for ref in refs:
            print(f"  {ref['title']:<30} {ref['path']}")
    for path in result["unmapped"]:
        print(f"Review manually: {path}")


if __name__ == "__main__":
    main()

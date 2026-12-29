"""Reconcile repository guidance from declarative inputs. Never run source code."""

import argparse
import ast
import json
import os
import re
import subprocess
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
ROLES = ("admin", "deploy", "dev")
REFERENCE = "docs/OPERATING_REFERENCE.md"
SKILL = "skills/maintain-guidance/SKILL.md"
MARK = "<!-- operating-reference -->"


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, text=True)


def read(name):
    path = ROOT / name
    if path.resolve() != path or not path.is_relative_to(ROOT):
        raise ValueError(f"Unsafe guidance path {name}")
    return path.read_text(encoding="utf-8") if path.exists() else ""


def label(value):
    if not isinstance(value, str) or not re.fullmatch(
        r"[a-zA-Z0-9_./:@+-]{1,90}", value
    ):
        raise ValueError("Check interface labels before publishing them")
    return f"`{value}`"


def workflow(body):
    config = yaml.load(body, Loader=yaml.BaseLoader)
    triggers = config["on"]
    if isinstance(triggers, str):
        triggers = [triggers]
    lines = ["Events — " + ", ".join(map(label, sorted(triggers)))]
    if isinstance(triggers, dict):
        for event in ("workflow_dispatch", "workflow_call"):
            for name, spec in ((triggers.get(event) or {}).get("inputs") or {}).items():
                kind = spec.get("type", "string")
                required = "required" if spec.get("required") == "true" else "optional"
                options = spec.get("options", [])
                text = f"- {label(name)} ({required}, {label(kind)})"
                if options:
                    text += " — " + ", ".join(map(label, options))
                default = spec.get("default")
                if default and (default in options or kind == "boolean"):
                    text += f" (default {label(default)})"
                lines.append(text)
    return "\n\n".join([lines[0], "\n".join(lines[1:])]).rstrip()


def roles(body):
    entries = {}
    for node in ast.parse(body).body:
        if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            if node.target.id == "ALL_ACTIONS":
                entries["all"] = ast.literal_eval(node.value)
            if node.target.id in ("GLOBAL_ROLE_ACTIONS", "BUILT_IN_ROLES"):
                entries[node.target.id] = {
                    ast.literal_eval(k): entries["all"]
                    if isinstance(v, ast.Name) and v.id == "ALL_ACTIONS"
                    else ast.literal_eval(v)
                    for k, v in zip(node.value.keys, node.value.values)
                }
    result = []
    for group, title in [
        ("GLOBAL_ROLE_ACTIONS", "Global"),
        ("BUILT_IN_ROLES", "Entity"),
    ]:
        result.append(f"#### {title} assignments\n")
        for role, actions in sorted(entries[group].items()):
            result.append(
                f"- {label(role)} — "
                + (", ".join(map(label, sorted(actions))) or "no direct actions")
            )
        result.append("")
    return "\n".join(result).strip()


def interface(name, body):
    if not body:
        raise ValueError(f"Review removed source {name}")
    if name.endswith(".yml"):
        return workflow(body)
    if name == "package.json":
        commands = json.loads(body)["scripts"]
        return "Available scripts — " + ", ".join(
            label(k)
            for k in sorted(commands)
            if k.split(":")[0]
            in {
                "build",
                "bootstrap",
                "dev",
                "lint",
                "typecheck",
                "test",
                "check",
                "sync",
                "format",
                "release",
            }
        )
    if name == "app-targets.json":
        return "\n".join(
            f"- {label(k)} → {label(v['cli_environment'])}"
            for k, v in sorted(json.loads(body)["targets"].items())
        )
    if name.endswith("/roles.py"):
        return roles(body)
    raise ValueError(name)


def outputs(config, get):
    ref = [
        "# Operating reference",
        "Generated from tracked sources. Read the procedure before choosing an operation. Required fields describe the input form. A write can require additional evidence and approval.",
    ]
    instructions = []
    skill = [
        "---",
        "name: maintain-guidance",
        "description: Use when planning or implementing behavior changes, checking documentation drift or addressing prior guidance findings.",
        "---",
        "",
        "# Own the change through review",
        "",
        "Start with the session checklist in docs/README.md. Load context for planned paths, then run impact on the actual diff. Coordinate overlapping guidance through the active Ledger plan where available. Share only neutral scope and counts.",
        "Check each direct finding against the implementation. Fix related drift in this PR. Keep uncertain or independent findings open with evidence and a next step. Never mark a claim resolved from a matching name alone.",
        "Update the owning manual, diagrams, applicable instructions and canonical skills together. Keep unchanged rules in one place. Verify examples and a negative scenario. Run finalize on the actual PR body before handoff.",
        "",
        "Run `python3 scripts/guidance.py --changed origin/main --json`. Classify unmapped paths and read the applicable instructions. Compare the affected procedures below with the changed sources.",
        "Find affected sections with `python3 scripts/guidance_index.py --source PATH`. For a task query, filter by role with e.g. `--role deploy`. Verify each proposed correction in the owning implementation. Similarity alone cannot establish correctness.",
        "",
        "",
    ]
    for role in ROLES:
        data = config[role]
        guide = data["guide"]
        if not get(guide):
            raise ValueError(f"Missing procedure {guide}")
        files = data["sources"]
        if not files:
            raise ValueError(role)
        primary = Path(files[0]).name
        instructions.append(f"{role} {label(primary)}")
        skill.append(
            f"- {role.capitalize()} — read `{guide}` and verify {', '.join(label(n) for n in files)}. {data['check']}"
        )
        ref.extend(
            [
                f"## {role.capitalize()}",
                f"[Open the procedure](../{guide}). {data['check']}",
            ]
        )
        for name in files:
            ref.extend(
                [f"### [{Path(name).name}](../{name})", interface(name, get(name))]
            )
    skill.extend(
        [
            "",
            "Update the owning manual and decision rules when behavior changes. Run `python3 scripts/guidance_sync.py --write` with PyYAML installed. Inspect the diff, run the role checks in `docs/README.md` and rerun without `--write`. Report unresolved drift. Never deploy or change permissions to validate documentation.",
        ]
    )
    agent = get("AGENTS.md")
    if agent.count(MARK) != 1 or not any(
        s.startswith(MARK) for s in agent.splitlines()
    ):
        raise ValueError("Restore the managed AGENTS.md line")
    line = (
        MARK
        + " Consult the [operating reference](docs/OPERATING_REFERENCE.md) before acting ("
        + ", ".join(instructions)
        + "). Start each change with `maintain-guidance` and the [session checklist](docs/README.md#session-checklist). Update affected manuals, instructions and skills in the same PR. Verify direct findings before handoff."
    )
    result = {
        "AGENTS.md": re.sub("^" + re.escape(MARK) + ".*$", line, agent, flags=re.M),
        REFERENCE: "\n\n".join(ref) + "\n",
    }
    for folder in (".claude/", ".agents/"):
        result[folder + SKILL] = "\n".join(skill) + "\n"
    return result


def mirrors(config, files):
    for source, targets in config.get("copies", {}).items():
        names = {
            p
            for p in files
            if p.endswith("/SKILL.md") and not p.endswith("/maintain-guidance/SKILL.md")
        }
        for target in targets:
            for path in sorted(names):
                if (
                    path.startswith(target)
                    and source + path[len(target) :] not in names
                ):
                    raise ValueError(
                        f"Review orphan skill {path} before removing or renaming it"
                    )
                if path.startswith(source):
                    yield path, target + path[len(source) :]


def plan(config, files, get):
    from guidance_prose import revise

    expected = outputs(config, get)
    expected.update(revise(config, get))
    for source, target in mirrors(config, files):
        body = get(source)
        if not body.strip():
            raise ValueError(f"Empty skill source {source}")
        expected[target] = body
    return {path: body for path, body in expected.items() if get(path) != body}


def check_policy(config, base):
    if not base:
        return []
    changed = set(git("diff", "--name-only", "--no-renames", base, "HEAD").splitlines())
    missing = []
    for role in ROLES:
        data = config[role]
        if changed.intersection(data["policy"]) and not changed.intersection(
            [data["guide"], *data.get("related", [])]
        ):
            missing.append(
                f"{role} — review {data['guide']} or explain unchanged behavior in the PR"
            )
    return missing


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--base")
    args = parser.parse_args()
    config = json.loads(read("scripts/guidance_sources.json"))
    files = set(git("ls-files").splitlines())
    stale = plan(config, files, read)
    if args.write:
        for name, body in stale.items():
            dest = ROOT / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_text(body, encoding="utf-8")
    missing = check_policy(config, args.base)
    event = os.environ.get("GITHUB_EVENT_NAME")
    if event == "pull_request":
        pr = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())[
            "pull_request"
        ]
        if re.search(r"(?m)^Guidance unchanged: [^\r\n]{30,}$", pr.get("body") or ""):
            missing = []
    report = [
        "## Operating guidance",
        f"{len(stale)} generated changes · {len(missing)} procedure reviews",
    ]
    for role in ROLES:
        data = config[role]
        report.append(
            f"- **{role}** — {data['guide']} ({len(data['sources'])} checked sources)"
        )
    report.extend(f"- Refresh `{name}`" for name in stale)
    report.extend("- " + line for line in missing)
    print("\n".join(report))
    if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(summary, "a") as out:
            print("\n".join(report), file=out)
    if stale and not args.write:
        raise SystemExit("Run python3 scripts/guidance_sync.py --write")
    if missing and event == "pull_request":
        raise SystemExit("Review procedure impact before merging")


if __name__ == "__main__":
    main()

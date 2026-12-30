"""Recompute bounded handbook facts. Never run examples or mark prose resolved."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from guidance_index import current
from guidance_prose import revise
from guidance_semantic import LIMIT, canonical, chunks, read, git


def digest(raw):
    return hashlib.sha256(raw.encode()).hexdigest()


def assertions(config, get):
    for rule in config["prose"]:
        _, path, source, field, prefix, _ = rule
        ok = not revise({"prose": [rule]}, get)
        yield path, get(path).index(prefix), source, field, ok
    import shlex
    from guidance_session import parse_session

    path = "docs/README.md"
    body = get(path)
    phases = set()
    for match in re.finditer(
        r"^python3 scripts/guidance_session\.py (.+)$", body, re.M
    ):
        try:
            _, args = parse_session(shlex.split(match[1]))
        except SystemExit as error:
            raise ValueError("Invalid handbook invocation") from error
        phases.add(args.phase)
        ok = (
            args.phase in {"context", "backlog", "impact", "verify", "finalize"}
            and (args.phase != "backlog" or bool(args.queue or args.github))
            and bool(args.body_file) == (args.phase in {"verify", "finalize"})
        )
        yield (
            path,
            match.start(),
            "scripts/guidance_session.py",
            "arguments." + args.phase,
            ok,
        )
    if not {"context", "backlog", "impact", "verify", "finalize"} <= phases:
        raise ValueError("Missing session examples")

    import yaml

    for path in sorted(canonical(config, get)):
        body = get(path)
        # Match literal repository workflow invocations only. Do not execute shell.
        for call in re.finditer(
            r"^ *gh workflow run ([\w-]+\.ya?ml)(?=\s|$)", body, re.M
        ):
            source = ".github/workflows/" + call[1]
            raw = get(source)
            on = yaml.load(raw, Loader=yaml.BaseLoader)["on"]
            yield (
                path,
                call.start(),
                source,
                "workflow_dispatch",
                on == "workflow_dispatch"
                or (isinstance(on, (dict, list)) and "workflow_dispatch" in on),
            )
            # Parse literal field names and choices. Never expand variables,
            # read @files or evaluate shell expressions from the example.
            inputs = (
                (on["workflow_dispatch"] or {}).get("inputs", {})
                if isinstance(on, dict) and "workflow_dispatch" in on
                else {}
            )
            command = body[call.end() :].replace("\\\n", " ").split("\n", 1)[0]
            args = shlex.split(command, comments=True)
            supplied = set()
            valid = True
            for index, arg in enumerate(args):
                if arg in {"-f", "-F", "--field", "--raw-field"}:
                    if index + 1 >= len(args):
                        valid = False
                        break
                    pair = args[index + 1]
                elif arg.startswith(("--field=", "--raw-field=")):
                    pair = arg.split("=", 1)[1]
                elif arg.startswith(("-f", "-F")):
                    pair = arg[2:]
                else:
                    continue
                key, sep, value = pair.partition("=")
                if key not in inputs or not sep or key in supplied:
                    valid = False
                    break
                supplied.add(key)
                choices = inputs[key].get("options")
                if choices and value not in choices:
                    valid = False
            required = {
                k
                for k, spec in inputs.items()
                if spec.get("required") == "true" and "default" not in spec
            }
            yield (
                path,
                call.start(),
                source,
                "literal-fields",
                valid and required <= supplied,
            )


def report(config, get=read):
    sections = []
    facts = []
    for path, roles in sorted(canonical(config, get).items()):
        body = get(path)
        for offset, raw in chunks(body, LIMIT):
            if not raw.strip():
                continue
            sections.append(
                dict(
                    manual=path,
                    roles=sorted(roles),
                    line=1 + body.count("\n", 0, offset),
                    start=offset,
                    end=offset + len(raw),
                    text_sha256=digest(raw),
                    review_key=digest(
                        json.dumps(
                            [digest(raw.strip()), path, 1 + body.count("\n", 0, offset)]
                        )
                    )[:16],
                    review="open",
                    facts=[],
                )
            )
    seen = {}
    for path, offset, source, field, ok in assertions(config, get):
        (section,) = [
            s
            for s in sections
            if s["manual"] == path and s["start"] <= offset < s["end"]
        ]
        anchor = (path, source, field, get(path)[offset:].splitlines()[0].strip())
        seen[anchor] = seen.get(anchor, 0) + 1
        identity = digest(json.dumps([anchor, seen[anchor]]))
        facts.append(
            dict(
                id=identity,
                manual=path,
                line=1 + get(path).count("\n", 0, offset),
                source=source,
                source_sha256=digest(get(source)),
                field=field,
                status="pass" if ok else "fail",
            )
        )
        section["facts"].append(identity)
    if not facts or len({f["id"] for f in facts}) != len(facts):
        raise ValueError("Missing or ambiguous fact identity")
    return dict(schema=1, sections=sections, facts=facts)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--publish", action="store_true")
    args = parser.parse_args()
    data = report(current())
    failed = [f for f in data["facts"] if f["status"] != "pass"]
    total = len(data["sections"])
    covered = sum(bool(s["facts"]) for s in data["sections"])
    checks = len(data["facts"])
    print(
        f"{checks} facts, {len(failed)} failures, {covered}/{total} sections with partial evidence",
        file=sys.stderr,
    )
    for f in failed:
        print(
            f"{f['manual']}:{f['line']} review {f['field']} against {f['source']}",
            file=sys.stderr,
        )
    data["revision"] = git("rev-parse", "HEAD").decode().strip()
    data["checker_sha256"] = digest(read("scripts/guidance_claims.py"))
    if args.publish:
        if data["revision"] != os.environ["GITHUB_SHA"]:
            raise ValueError("Unexpected revision")
        attempt = int(os.environ["GITHUB_RUN_ATTEMPT"])
        data["attempt"] = attempt
        target = Path(os.environ["RUNNER_TEMP"]) / "claims.json"
        marker = f"claims-v1-{total}-{covered}-{checks}-{len(failed)}-{attempt}"
        case = re.fullmatch(
            r"([1-9][0-9]{0,5})-([1-9][0-9]{0,5})", os.environ.get("CASE_RECEIPT", "")
        )
        # A failed-job retry can reuse a previous selection. Never attribute
        # that attempt's tests to a new run attempt.
        if case and int(case[1]) == attempt:
            data["behavior_cases"] = int(case[2])
            marker = f"claims-v2-{total}-{covered}-{checks}-{len(failed)}-{data['behavior_cases']}-{attempt}"
        with open(os.environ["GITHUB_OUTPUT"], "a") as out:
            print("marker=" + marker, file=out)
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as out:
            print(
                f"### Executable facts\n\n{checks} checked, {len(failed)} failed. Partial evidence in {covered}/{total} sections. See claims.json. All prose still needs review.",
                file=out,
            )
    else:
        target = None
    if target:
        target.write_text(json.dumps(data, indent=2) + "\n")
    elif args.json:
        print(json.dumps(data))
    if failed and not args.publish:
        raise SystemExit(1)


if __name__ == "__main__":
    main()

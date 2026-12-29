"""Plan and verify a single change. Never execute repository code or handbook examples."""

import argparse
import hashlib
import datetime as dt
import io
import json
import os
from pathlib import Path
import re
import subprocess
import zipfile

ROLES = ("admin", "deploy", "dev")
MAX_BYTES = 8_000_000


def load(path):
    if path.is_symlink() or not path.is_file() or path.stat().st_size > MAX_BYTES:
        raise ValueError("Missing or unsafe session input")
    return json.loads(path.read_bytes())


def receipt(repo, api):
    """Read only successful main receipts from the named repository."""
    if not re.fullmatch(r"[a-zA-Z0-9_-]+/[a-zA-Z0-9_.-]+", repo) or repo.endswith(
        ("/.", "/..")
    ):
        raise ValueError("Expected owner/repository")
    best = None
    checked = 0
    for page in range(1, 6):
        artifacts = api(f"artifacts?per_page=100&page={page}")["artifacts"]
        for a in artifacts:
            match = re.fullmatch(
                r"manual-v1-(\d+)-(\d+)-(\d+)-(?:\d+-){13}(\d+)", a["name"]
            )
            if not match or a["expired"] or match[2] != match[3]:
                continue
            ref = a["workflow_run"]
            if ref["head_branch"] != "main" or (best and a["created_at"] <= best[0]):
                continue
            checked += 1
            if checked > 12:
                raise ValueError("Receipt lookup exceeded its bound")
            run = api(f"runs/{int(ref['id'])}")
            if (
                run["path"] == ".github/workflows/guidance-corrections.yml"
                and run["head_repository"]["full_name"] == repo
                and run["event"] in ("schedule", "workflow_dispatch", "push")
                and run["head_branch"] == "main"
                and run["head_sha"] == ref["head_sha"]
                and run["status"] == "completed"
                and run["conclusion"] == "success"
                and run["run_attempt"] == int(match[4])
                and (not best or run["created_at"] > best[0])
            ):
                best = (run["created_at"], a, run)
        if best or len(artifacts) < 100:
            break
    if not best:
        raise ValueError("No verified full receipt available")
    stamp, a, run = best
    if a["size_in_bytes"] > MAX_BYTES:
        raise ValueError("Oversized receipt")
    payload = api(f"artifacts/{int(a['id'])}/zip")
    with zipfile.ZipFile(io.BytesIO(payload)) as archive:
        entry = archive.getinfo("review-queue.json")
        if entry.file_size > MAX_BYTES:
            raise ValueError("Oversized queue")
        queue = json.loads(archive.read(entry))
    if queue["revision"] != run["head_sha"]:
        raise ValueError("Receipt revision mismatch")
    age = dt.datetime.now(dt.timezone.utc) - dt.datetime.fromisoformat(
        stamp.replace("Z", "+00:00")
    )
    if not dt.timedelta(0) <= age <= dt.timedelta(days=8):
        raise ValueError("No current full receipt")
    return queue, dict(run=run["id"], created=stamp)


def github(repo):
    def api(route):
        raw = subprocess.check_output(
            ["gh", "api", "--hostname", "github.com", f"repos/{repo}/actions/{route}"],
            timeout=30,
            stderr=subprocess.DEVNULL,
        )
        return raw if route.endswith("/zip") else json.loads(raw)

    return receipt(repo, api)


def affected(config, paths):
    owners = {}
    for manual, files in config["handbook_sources"].items():
        for path in files:
            if path in paths:
                owners.setdefault(path, set()).add(manual)
    for role in ROLES:
        spec = config[role]
        for path in set(spec["policy"] + spec["sources"]) & paths:
            owners.setdefault(path, set()).add(spec["guide"])
    return {path: sorted(values) for path, values in sorted(owners.items())}


def matches(queue, paths, spans=None):
    """Prioritize exact edited lines. Retain all other path hits as context."""
    if queue["schema"] != 1 or not re.fullmatch("[0-9a-f]{40}", queue["revision"]):
        raise ValueError("Invalid review queue")
    rows = []
    for group in queue["groups"]:
        for item in group["occurrences"]:
            if item["priority"] not in ("P0", "P1"):
                continue
            manual, line = item["manual"], item["line"]
            hits = [
                (p, n)
                for p, n in [
                    [manual, line],
                    *item["sources"],
                    *item.get("additional_locations", []),
                ]
                if p in paths
            ]
            if not hits:
                continue
            direct = spans is not None and any(
                n <= hi and lo <= (item.get("end_line", n) if p == manual else n)
                for p, n in hits
                for lo, hi in spans.get(p, ())
            )
            key = hashlib.sha256(
                json.dumps([group["id"], manual, line]).encode()
            ).hexdigest()[:16]
            rows.append(
                dict(
                    id=key,
                    priority=item["priority"],
                    manual=manual,
                    line=line,
                    reason=item["evidence"],
                    end_line=item.get("end_line", line),
                    action=item.get("action", "verify"),
                    roles=item.get("roles", []),
                    risks=item.get("risks", []),
                    read_only=item.get("read_only", False),
                    hits=hits,
                    direct=direct,
                )
            )
    return sorted(
        rows, key=lambda x: (not x["direct"], x["priority"], x["manual"], x["line"])
    )


def backlog(root, queue, origin=None):
    """Check all P0/P1 occurrences without evaluating examples or exporting prose."""
    if queue is None:
        raise ValueError("Provide --queue or --github for a full review")
    root = root.resolve(strict=True)
    tracked = set(git(root, "ls-files", "-z").split("\0"))
    counts = {"P0": 0, "P1": 0}
    files = {}
    rows = []
    for group in queue["groups"]:
        for item in group["occurrences"]:
            level = item["priority"]
            if level not in counts:
                continue
            path = item["manual"]
            if path not in files:
                dest = root / path
                files[path] = None
                if (
                    path in tracked
                    and path.endswith(".md")
                    and ".." not in Path(path).parts
                    and dest.resolve() == dest
                    and dest.is_file()
                    and dest.stat().st_size <= MAX_BYTES
                ):
                    files[path] = dest.read_bytes().decode("utf-8")
            body = files[path]
            start, length = item.get("start"), item.get("length")
            state = "missing" if body is None else "legacy"
            if body is not None and type(start) is int and type(length) is int:
                raw = body[start : start + length]
                same = (
                    start >= 0
                    and length > 0
                    and len(raw) == length
                    and hashlib.sha256(raw.strip().encode()).hexdigest() == group["id"]
                    and body.count("\n", 0, start) + 1 == item["line"]
                )
                state = "current" if same else "changed"
            single = dict(queue, groups=[dict(group, occurrences=[item])])
            row = matches(single, {path})[0]
            row.update(
                text_state=state,
                sources=item["sources"],
                additional_locations=item.get("additional_locations", []),
                related_locations=item.get("related_locations", []),
            )
            counts[level] += 1
            rows.append(row)
    if queue["schema"] != 1 or not re.fullmatch("[0-9a-f]{40}", queue["revision"]):
        raise ValueError("Invalid review queue")
    rows.sort(key=lambda r: (r["priority"], r["manual"], r["line"]))
    return dict(
        schema="lykomi.guidance.backlog.v1",
        revision=queue["revision"],
        receipt=origin or {},
        counts=counts,
        findings=rows,
    )


def evaluate(plan, body):
    """A claim needs review. Neither a note nor a lexical match closes a finding."""
    errors = []
    body = re.sub(r"<!--.*?-->", "", body, flags=re.S)
    body = re.sub(r"(?ms)^ *(?:```|~~~).*?^ *(?:```|~~~).*?$", "", body)
    reasons = re.findall(r"^Guidance unchanged: (.+)$", body, re.M)
    reason = any(
        len(r.strip()) >= 30 and len(set(r.lower().split())) >= 5 for r in reasons
    )
    review = bool(plan["owners"] or any(plan.get("updates", {}).values()))
    if review and not reason:
        checks = re.findall(r"^Guidance review: (.+)$", body, re.M)
        if not any(
            len(line.strip()) >= 30 and len(set(line.lower().split())) >= 5
            for line in checks
        ):
            errors.append(
                "Guidance review: describe the behavior, instructions, skills and scenario checked"
            )
    if (
        (review and not plan["summary"]["queue_loaded"]) or plan.get("unverified_paths")
    ) and not re.search(r"^Guidance fallback: \S.{29,}$", body, re.M):
        errors.append(
            "Guidance fallback: explain the manual check for missing or shifted audit evidence"
        )
    for source, owners in plan["owners"].items():
        if not set(owners).intersection(plan["changed"]) and not reason:
            errors.append(
                f"{source}: update an owning manual or explain Guidance unchanged"
            )
    for item in plan["findings"]:
        if not item["direct"]:
            continue
        key = item["id"]
        lines = re.findall(rf"^Finding {key}: (fixed|verified|open) (.+)$", body, re.M)
        if len(lines) != 1 or len(lines[0][1].strip()) < 20:
            errors.append(f"Finding {key}: provide one disposition and evidence")
        elif lines[0][0] == "fixed" and item["manual"] not in plan["changed"]:
            errors.append(f"Finding {key}: fixed requires a manual change")
    return errors


def git(root, *args):
    return subprocess.check_output(
        ["git", "-c", "core.fsmonitor=false", *args], cwd=root, stderr=subprocess.PIPE
    ).decode()


def blobs(root, revision, paths):
    """Only keep object IDs for the paths cited by a receipt."""
    if not paths:
        return {}
    raw = git(root, "ls-tree", "-r", "-z", revision)
    result = {}
    for entry in raw.split("\0"):
        info, _, path = entry.partition("\t")
        if path in paths:
            result[path] = info.split()[-1]
    return result


def changes(root, base):
    oid = git(
        root, "rev-parse", "--verify", "--end-of-options", base + "^{commit}"
    ).strip()
    start = git(root, "merge-base", oid, "HEAD").strip()
    paths = set(
        git(
            root,
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--name-only",
            "--no-renames",
            "-z",
            start,
            "--",
        ).split("\0")
    ) - {""}
    paths.update(
        git(root, "ls-files", "-z", "--others", "--exclude-standard").split("\0")
    )
    paths.discard("")
    return start, paths


def session(root, base="origin/main", paths=None, queue=None, origin=None, body=None):
    root = root.resolve(strict=True)
    file = root / "scripts/guidance_sources.json"
    if file.resolve() != file:
        raise ValueError("Unsafe guidance source map")
    config = load(file)
    start = None
    if paths is None:
        start, paths = changes(root, base)
    paths = {str(Path(p)) if p else "" for p in paths}
    if any(not p or Path(p).is_absolute() or ".." in Path(p).parts for p in paths):
        raise ValueError("Expected repository-relative paths")
    tracked = set(git(root, "ls-files", "-z").split("\0"))
    instructions = {
        str(parent / name)
        for p in paths
        for parent in Path(p).parents
        for name in ("AGENTS.md", "CLAUDE.md")
    }
    skills = {
        p
        for p in tracked
        if p.endswith("/SKILL.md")
        and (
            p.endswith("/maintain-guidance/SKILL.md")
            or any(Path(x).is_relative_to(Path(p).parent) for x in paths)
        )
    }
    owners = affected(config, paths)
    if start:
        # Removing a binding in the same patch cannot erase the obligation.
        previous = json.loads(
            git(root, "show", start + ":scripts/guidance_sources.json")
        )
        for path, manuals in affected(previous, paths).items():
            owners[path] = sorted(set(owners.get(path, [])) | set(manuals))
    for manual in set().union(*owners.values()) | paths:
        if manual.endswith("/SKILL.md"):
            skills.add(manual)
    affected_paths = paths.union(*owners.values())
    roles = [
        r
        for r in ROLES
        if affected_paths.intersection(
            [
                config[r]["guide"],
                *config[r]["sources"],
                *config[r]["policy"],
                *config[r].get("related", []),
                *config[r].get("manuals", []),
            ]
        )
    ]
    if any(Path(p).name in {"AGENTS.md", "CLAUDE.md", "SKILL.md"} for p in paths):
        roles = list(ROLES)
    roles = roles or list(ROLES)
    index = root / "docs/README.md"
    if (
        index.resolve() == index
        and index.is_file()
        and index.stat().st_size <= MAX_BYTES
    ):
        for row in index.read_text(encoding="utf-8").splitlines():
            if any(row.startswith(f"| `{role}` |") for role in roles):
                skills.update(
                    path
                    for path in re.findall(r"\]\(\.\./([^()]+/SKILL.md)\)", row)
                    if path in tracked
                )
    for role in roles:
        for path in config[role].get("related", []):
            if path.endswith("/SKILL.md"):
                skills.add(path)
    changed_guidance = {
        "manuals": sorted(
            p
            for p in paths
            if p.endswith(".md")
            and (
                p in config["handbook_sources"]
                or "docs" in Path(p).parts
                or Path(p).name == "README.md"
                or p in affected_paths.intersection({config[r]["guide"] for r in ROLES})
            )
            and Path(p).name not in ("AGENTS.md", "CLAUDE.md", "SKILL.md")
        ),
        "instructions": sorted(
            p
            for p in paths
            if Path(p).name in ("AGENTS.md", "CLAUDE.md")
            or p.endswith("instructions.md")
        ),
        "skills": sorted(p for p in paths if "/skills/" in p),
    }
    plan = dict(
        schema="lykomi.guidance.session.v1",
        base=start,
        changed=sorted(paths),
        updates=changed_guidance,
        owners=owners,
        instructions=sorted(instructions & tracked),
        skills=sorted(skills),
        roles=roles,
        receipt=dict(origin or {}),
        findings=[],
        unverified_paths=[],
    )
    if queue is not None:
        rows = matches(queue, paths)
        spans = {}
        if start:
            cited = {p for x in rows for p, _ in x["hits"]}
            current = blobs(root, start, cited)
            prior = queue.get("blobs")
            if prior is None:
                try:
                    prior = blobs(root, queue["revision"], cited)
                except subprocess.CalledProcessError:
                    prior = {}
            for path in sorted(cited):
                if path not in current or current[path] != prior.get(path):
                    plan["unverified_paths"].append(path)
                    continue
                diff = git(
                    root,
                    "--literal-pathspecs",
                    "diff",
                    "--no-ext-diff",
                    "--no-textconv",
                    "--no-renames",
                    "-U0",
                    start,
                    "--",
                    path,
                )
                spans[path] = [
                    (int(n), int(n) + int(count or 1) - 1)
                    for n, count in re.findall(r"^@@ -(\d+)(?:,(\d+))? ", diff, re.M)
                ]
        plan["receipt"]["revision"] = queue["revision"]
        plan["findings"] = matches(queue, paths, spans)
    plan["summary"] = dict(
        changed=len(paths),
        sources=len(owners),
        matched=len(plan["findings"]),
        direct=sum(x["direct"] for x in plan["findings"]),
        queue_loaded=queue is not None,
    )
    plan["errors"] = evaluate(plan, body) if body is not None else []
    plan["state"] = (
        "planned"
        if body is None
        else "incomplete"
        if plan["errors"]
        else "ready-for-review"
    )
    plan["ledger_note"] = (
        f"Guidance {plan['state']}. {len(owners)} source changes. "
        + (
            f"{plan['summary']['direct']} direct findings."
            if queue is not None
            else "Audit unavailable."
        )
    )
    return plan


def fetch_ci():
    """Only invoked from the trusted base before installing project dependencies."""
    import urllib.request

    repo = os.environ["GITHUB_REPOSITORY"]
    dest = Path(os.environ["RUNNER_TEMP"]) / "guidance-receipt.json"

    class SecureRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            if not newurl.startswith("https://"):
                raise ValueError("Invalid redirect")
            return super().redirect_request(req, fp, code, msg, headers, newurl)

    def api(route):
        req = urllib.request.Request(
            f"https://api.github.com/repos/{repo}/actions/{route}"
        )
        req.add_unredirected_header("Authorization", "Bearer " + os.environ["GH_TOKEN"])
        with urllib.request.build_opener(SecureRedirect).open(req, timeout=12) as res:
            raw = res.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError("Oversized API response")
        return raw if route.endswith("/zip") else json.loads(raw)

    try:
        queue, origin = receipt(repo, api)
    except (OSError, ValueError, KeyError, TypeError, zipfile.BadZipFile):
        print(
            "::warning::Verified full handbook receipt unavailable. Document the manual review."
        )
        return
    dest.write_text(json.dumps([queue, origin]))


def report(result):
    fields = result["summary"]
    lines = [
        "### Session guidance",
        f"{fields['sources']} mapped inputs · {fields['matched']} related findings · {fields['direct']} direct matches",
        "Check manuals, scoped instructions, reusable skills and role tests in this change.",
    ]
    for key, paths in result["updates"].items():
        lines.append(f"- {key} changed · {len(paths)}")
    if result["errors"]:
        lines.append(
            "Session incomplete. See the JSON errors and the session guidance in docs/README.md."
        )
    if result["unverified_paths"]:
        lines.append(
            "Audit coordinates changed or unavailable. Check unverified_paths manually and add Guidance fallback."
        )
    if not fields["queue_loaded"]:
        lines.append("No verified full receipt loaded. Do not infer a clean backlog.")
    for item in result["findings"]:
        if item["direct"]:
            lines.append(
                f"- {item['priority']} · {item['id']} · line {item['line']} · add a Finding disposition in the PR."
            )
    return "\n".join(lines)


def parse_session(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "phase",
        choices=["backlog", "context", "impact", "verify", "finalize", "ci", "fetch"],
    )
    parser.add_argument("--base", default="origin/main")
    parser.add_argument("--paths", nargs="+")
    parser.add_argument("--body-file", type=Path)
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--github", metavar="OWNER/REPO")
    source.add_argument("--queue", type=Path)
    args = parser.parse_args(argv)
    if (args.phase == "context") != bool(args.paths):
        parser.error("Provide --paths only for context")
    return parser, args


def main():
    parser, args = parse_session()
    if args.phase == "fetch":
        return fetch_ci()
    root = Path(__file__).resolve().parents[1]
    queue = origin = body = None
    if args.phase == "ci":
        if os.getenv("GITHUB_EVENT_NAME") != "pull_request":
            return
        path = Path(os.environ["RUNNER_TEMP"]) / "guidance-receipt.json"
        if path.exists():
            queue, origin = load(path)
        body = (
            load(Path(os.environ["GITHUB_EVENT_PATH"]))["pull_request"].get("body")
            or ""
        )
    else:
        if args.github:
            queue, origin = github(args.github)
        elif args.queue:
            queue = load(args.queue)
        if args.phase == "backlog":
            if queue is None:
                parser.error("Provide --queue or --github for a full review")
            print(json.dumps(backlog(root, queue, origin), indent=2))
            return
        if args.phase in ("verify", "finalize"):
            if not args.body_file or args.paths:
                parser.error("Use --body-file and the full change for verification")
            body = args.body_file.read_text()
    result = session(root, args.base, args.paths, queue, origin, body)
    if args.phase == "ci" and os.getenv("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as out:
            print(report(result), file=out)
    print(json.dumps(result, indent=2))
    if result["errors"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()

"""Publish a draft from approved generators on main. Never checkout or run PR code."""

import base64
import functools
import json
import os
import re
import subprocess
from pathlib import Path

from guidance_sync import ROOT, git, plan, read

PREFIX = "docs/guidance-sync-"
TITLE = "Refresh operating guidance from repository sources"
BODY = """Review the generated admin, deployment and development references against the source revision. Check the owning procedures and run Guidance impact before merging. Changes to permissions, releases and environments require separate review.

Stage scope is documentation only. No deployment.

Release impact: none"""


def api(route, payload=None):
    command = ["gh", "api", "repos/{owner}/{repo}/" + route]
    if payload is not None:
        command += ["--input", "-"]
    return json.loads(
        subprocess.check_output(
            command,
            input=json.dumps(payload).encode() if payload is not None else None,
            cwd=ROOT,
        )
    )


def target(event, repo, main):
    if "workflow_run" not in event:
        return "main", main
    run = event["workflow_run"]
    if (
        run["event"] != "pull_request"
        or run["head_repository"]["full_name"] != repo
        or run["path"] != ".github/workflows/guidance-impact.yml"
        or len(run["pull_requests"]) != 1
    ):
        return None
    pr = api("pulls/" + str(int(run["pull_requests"][0]["number"])))
    head = pr["head"]
    if (
        pr["state"] != "open"
        or pr["base"]["ref"] != "main"
        or head["repo"]["full_name"] != repo
        or head["sha"] != run["head_sha"]
        or head["ref"].startswith(PREFIX)
        or head["ref"] == "main"
        or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_./-]{0,180}", head["ref"])
    ):
        return None
    return head["ref"], head["sha"]


def changes(sha):
    # The allowlist and generator always come from main. Read data as Git blobs.
    config = json.loads(read("scripts/guidance_sources.json"))
    files = set(
        git(
            "ls-tree",
            "-r",
            "--name-only",
            "-z",
            sha,
            "--",
            ".agents/skills",
            ".claude/skills",
            "plugins/lykomi-ui/skills",
            "packages/create-lykomi-app/template/_agents/skills",
            "packages/create-lykomi-app/template/_claude/skills",
        ).split("\0")
    )

    @functools.lru_cache(maxsize=256)
    def get(path):
        entry = git("ls-tree", sha, "--", path)
        if not entry:
            return ""
        if (
            not entry.startswith("100644 blob ")
            or int(git("cat-file", "-s", f"{sha}:{path}")) > 512000
        ):
            raise ValueError("Unexpected source mode or size")
        return git("cat-file", "blob", f"{sha}:{path}")

    if get("scripts/guidance_prose.py") != read("scripts/guidance_prose.py"):
        raise ValueError("Review changed handbook logic")
    if get("scripts/guidance_sources.json") != read(
        "scripts/guidance_sources.json"
    ) or get("scripts/guidance_sync.py") != read("scripts/guidance_sync.py"):
        raise ValueError("Generator changed. Regenerate on the source branch.")
    return plan(config, files, get)


def publish(base, sha, updates, *, citations=None):
    if not updates:
        print("Guidance matches the selected sources.")
        return
    if len(updates) > 50 or sum(len(s) for s in updates.values()) > 750000:
        raise ValueError("Review large changes manually")
    semantic = citations is not None
    branch = PREFIX + ("semantic-" if semantic else "") + sha
    owner = os.environ["GITHUB_REPOSITORY"].split("/")[0]
    if api(f"pulls?state=all&head={owner}:{branch}"):
        print("This revision already has a proposal.")
        return
    if api("commits/" + base)["sha"] != sha:
        raise ValueError("Source moved before publication")
    parent = api("git/commits/" + sha)
    entries = []
    config = json.loads(read("scripts/guidance_sources.json"))
    manuals = {rule[1] for rule in config["prose"]}
    evidence = []
    for role, manual, source, field, *_ in config["prose"]:
        if manual in updates:
            evidence.append(f"- {role} · `{manual}` ← `{source}` ({field})")
    if semantic:
        from guidance_semantic import inventory

        if (
            base != "main"
            or set(updates).intersection(config.get("review_only", []))
            or not citations
            or not set(updates) <= set(inventory(config)[0])
        ):
            raise ValueError("Invalid semantic correction scope")
        manuals = set(updates)
        evidence = [
            "Offline model proposals. Confirm scope and meaning for each source line.",
            *citations,
        ]
        # Never reset an earlier proposal or open a competing draft.
        page = 1
        while True:
            pulls = api(f"pulls?state=open&base=main&per_page=100&page={page}")
            if any(
                (other["head"].get("repo") or {}).get("full_name")
                == os.environ["GITHUB_REPOSITORY"]
                and other["head"]["ref"].startswith(PREFIX + "semantic-")
                for other in pulls
            ):
                print("Review the existing semantic proposal before another draft.")
                return
            if len(pulls) < 100:
                break
            page += 1
    description = BODY
    if evidence:
        description = BODY.replace(
            "Stage scope",
            "Check the proposed prose against these sources at `"
            + sha
            + "`.\n\n"
            + "\n".join(evidence)
            + "\n\nStage scope",
        )
    for path, body in sorted(updates.items()):
        if (
            path not in manuals
            and path
            not in {
                "AGENTS.md",
                "docs/OPERATING_REFERENCE.md",
            }
            and not re.fullmatch(
                r"(?:\.(?:agents|claude)|packages/create-lykomi-app/template/_(?:agents|claude))/skills/[a-z0-9-]+/SKILL.md",
                path,
            )
        ):
            raise ValueError("Outside documentation allowlist")
        entries.append(dict(path=path, mode="100644", type="blob", content=body))
    tree = api("git/trees", dict(base_tree=parent["tree"]["sha"], tree=entries))
    commit = api("git/commits", dict(message=TITLE, tree=tree["sha"], parents=[sha]))
    refs = api("git/matching-refs/heads/" + branch)
    if not refs:
        api("git/refs", dict(ref="refs/heads/" + branch, sha=commit["sha"]))
    else:
        existing = api("git/commits/" + refs[0]["object"]["sha"])
        if (
            refs[0]["ref"] != "refs/heads/" + branch
            or existing["tree"]["sha"] != tree["sha"]
            or [p["sha"] for p in existing["parents"]] != [sha]
        ):
            raise ValueError("Existing branch differs. Never overwrite it.")
    if api("commits/" + base)["sha"] != sha:
        raise ValueError("Source moved during publication")
    pr = api(
        "pulls",
        dict(
            title=TITLE + (" (semantic review)" if semantic else ""),
            body=description,
            head=branch,
            base=base,
            draft=True,
        ),
    )
    print("Opened guidance draft", int(pr["number"]))


def outcomes():
    """Recently updated, repository-owned GitHub Actions drafts only."""
    from collections import Counter

    counts = Counter()
    for pr in api("pulls?state=all&base=main&sort=updated&direction=desc&per_page=100"):
        if (
            (pr.get("user") or {}).get("id") != 41898282
            or not re.fullmatch(PREFIX + "semantic-[a-f0-9]{40}", pr["head"]["ref"])
            or (pr["head"].get("repo") or {}).get("full_name")
            != os.environ["GITHUB_REPOSITORY"]
        ):
            continue
        counts["merged" if pr["merged_at"] else pr["state"]] += 1
    return [counts[k] for k in ("open", "merged", "closed")]


def receipt(directory):
    """Emit only numeric totals. Never send text, paths or model output to Meta."""
    from guidance_semantic import collect, selection, ROLES

    full, items = selection()
    rows, counts, updates, citations = collect(directory, items)
    if not items:
        raise ValueError("Empty semantic receipt")
    values = [len({t["path"] for t in items}), len(items), len(full)]
    values.extend(counts[k] for k in ("consistent", "unknown", "review", "edit"))
    summary = [
        "### Handbook results",
        "",
        "Task | Checked | Unclear | Review | Eligible edits",
        "---|---:|---:|---:|---:",
    ]
    from guidance_semantic import evaluate

    for role in ROLES:
        subset = [(i, r) for i, r in zip(items, rows) if role in i["roles"]]
        totals = evaluate([i for i, _ in subset], [r for _, r in subset])[0]
        summary.append(
            f"{role} | {len(subset)} | {totals['unknown']} | {totals['review']} | {totals['edit']}"
        )
        values.extend([totals["unknown"], totals["review"]])
    from guidance_semantic import review_queue, shared_sections

    groups = review_queue(items, rows, inventory_items=full)
    from guidance_session import blobs

    cited = {
        path
        for group in groups
        for item in group["occurrences"]
        for path, _ in [
            (item["manual"], item["line"]),
            *item["sources"],
            *item.get("additional_locations", []),
        ]
    }
    # Keep file identities in the repository-local receipt for shallow PR checks.
    identities = blobs(ROOT, "HEAD", cited)
    summary.extend(
        [
            "",
            f"Review queue · {len(groups)} groups, {sum(len(g['occurrences']) for g in groups)} locations. Download review-queue.json from the numeric receipt artifact.",
        ]
    )
    priorities = {
        key: sum(
            len(group["occurrences"]) for group in groups if group["priority"] == key
        )
        for key in ("P0", "P1", "P2")
    }
    summary.append(
        "Review order · "
        + " · ".join(f"{key} {count}" for key, count in priorities.items())
    )
    locations = [x for group in groups for x in group["occurrences"]]
    summary.append(
        f"Further identifier matches · {sum(bool(x['additional_locations']) for x in locations)} within sources · "
        f"{sum(bool(x['related_locations']) for x in locations)} in other source sets. Verify scope before use."
    )
    (Path(os.environ["RUNNER_TEMP"]) / "review-queue.json").write_text(
        json.dumps(
            dict(
                schema=1,
                revision=os.environ.get("GITHUB_SHA"),
                blobs=identities,
                groups=groups,
                priorities=priorities,
                shared_sections=shared_sections(full),
            ),
            separators=(",", ":"),
        )
    )
    values.extend(outcomes())
    values.append(int(os.environ["GITHUB_RUN_ATTEMPT"]))
    marker = "manual-v1-" + "-".join(map(str, values))
    with open(os.environ["GITHUB_OUTPUT"], "a") as out:
        print("receipt=" + marker, file=out)
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as out:
        print("\n".join(summary), file=out)
    (Path(os.environ["RUNNER_TEMP"]) / "counts.txt").write_text(marker + "\n")
    return updates, citations


def main():
    if (
        os.environ["GITHUB_REF"] != "refs/heads/main"
        or git("rev-parse", "HEAD").strip() != os.environ["GITHUB_SHA"]
    ):
        raise ValueError("Expected trusted main")
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    selected = target(event, os.environ["GITHUB_REPOSITORY"], os.environ["GITHUB_SHA"])
    if not selected:
        return
    base, sha = selected
    if not re.fullmatch("[a-f0-9]{40}", sha):
        raise ValueError("Invalid source revision")
    if base != "main":
        # Fetch objects only. Never persist authentication or materialize candidate files.
        auth = base64.b64encode(
            ("x-access-token:" + os.environ["GH_TOKEN"]).encode()
        ).decode()
        subprocess.run(
            [
                "git",
                "--config-env=http.https://github.com/.extraheader=READ_HEADER",
                "fetch",
                "--no-tags",
                "--no-recurse-submodules",
                "--depth=1",
                "origin",
                sha,
            ],
            cwd=ROOT,
            env={**os.environ, "READ_HEADER": "AUTHORIZATION: basic " + auth},
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    deterministic = changes(sha)
    publish(base, sha, deterministic)
    if base == "main" and os.getenv("SEMANTIC_REPORTS"):
        updates, citations = receipt(Path(os.environ["SEMANTIC_REPORTS"]))
        if updates and not deterministic:
            if api("commits/main")["sha"] != sha:
                print(
                    "::warning::Main moved. Keeping the audit for its original revision without opening a stale draft."
                )
                return
            publish(base, sha, updates, citations=citations)


if __name__ == "__main__":
    main()

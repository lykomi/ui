"""Build the handbook graph from the checked-out revision. No network or database."""

import argparse
import copy
import json
from pathlib import Path
import re
import subprocess

from guidance_semantic import CONFIG, ROLES, ROOT, inventory, read

# Keep customer content, internal plans and generated references outside discovery.
SHELVES = {"docs", "packages/eomi-cli/docs", "apps/spaces/docs"}
EXCLUDED = {"AGENTS.md", "CLAUDE.md", "SKILL.md", "OPERATING_REFERENCE.md"}
TOPICS = {
    "access": "permissions permission roles role denied login identity authorize zugriff rechte berechtigung berechtigungen anmeldung",
    "draft": "draft preview app apply maker publish publication entwurf vorschau veröffentlichen veröffentlichung",
    "deploy": "deploy deployment rollout provision promotion release rollback ausrollen bereitstellung rücknahme freigabe",
    "verify": "check tests validation verify lint prüfen testen validieren",
    "agent": "agents agent coding skill skills instructions codex claude anweisungen agenten",
    "cost": "cost costs spend billing usage budget kosten abrechnung verbrauch",
    "setup": "setup installation install starter bootstrap scaffold einrichten start erstellen",
    "retention": "purge retention expiry prune cleanup löschen aufbewahrung bereinigung",
}
ALIASES = {
    word: topic
    for topic, terms in TOPICS.items()
    for word in (topic + " " + terms).split()
}


def discover(config, names):
    """New manuals join the read-only queue until explicitly bound by a maintainer."""
    result = copy.deepcopy(config)
    declared = inventory(config)[0]
    for name in sorted(set(names)):
        p = Path(name)
        if name in declared or p.name in EXCLUDED or not name.endswith(".md"):
            continue
        if p.parent.as_posix() not in SHELVES or not re.fullmatch(
            r"[a-zA-Z0-9][\w.-]*\.md", p.name
        ):
            continue
        if re.search(
            r"(?i)(?:^|[-_])(?:plan|roadmap|changelog|migration|archive)(?:[-_.]|$)",
            p.name,
        ):
            continue
        role = "dev"
        if re.search(
            "deploy|release|rollback|provision|promotion|delivery", name, re.I
        ):
            role = "deploy"
        elif re.search("admin|security|permission|operator|monitor|access", name, re.I):
            role = "admin"
        result[role].setdefault("manuals", []).append(name)
        result.setdefault("review_only", []).append(name)
    return result


def current():
    tracked = (
        subprocess.check_output(
            ["git", "ls-files", "-z", "--", *sorted(SHELVES)], cwd=ROOT
        )
        .decode()
        .split("\0")
    )
    return discover(json.loads(read(CONFIG)), tracked)


def tokens(text):
    return set(re.findall(r"[^\W_]+", text.casefold()))


def topics(terms):
    return {ALIASES[t] for t in terms if t in ALIASES}


def graph(config):
    manuals, sources = inventory(config)
    skills = {
        Path(name).parent.name
        for name in subprocess.check_output(
            ["git", "ls-files", "-z", "--", "*/SKILL.md"], cwd=ROOT
        )
        .decode()
        .split("\0")
        if name
    }
    declared = inventory(json.loads(read(CONFIG)))[0]
    tagged = config.get("handbook_topics", {})
    if not tagged.keys() <= manuals.keys() or not all(
        set(tags) <= TOPICS.keys() for tags in tagged.values()
    ):
        raise ValueError("Unknown handbook or topic")
    for path, roles in sorted(manuals.items()):
        direct = sorted(config.get("handbook_sources", {}).get(path, []))
        yield dict(
            manual=path,
            roles=sorted(roles),
            topics=tagged.get(path, []),
            procedures={r: config[r]["guide"] for r in sorted(roles)},
            instructions=[
                str((parent / "AGENTS.md").relative_to(ROOT))
                for parent in reversed((ROOT / path).parents)
                if parent.is_relative_to(ROOT) and (parent / "AGENTS.md").is_file()
            ],
            skills=sorted(
                skills
                & set(
                    re.findall(
                        r"(?<![a-z0-9-])[a-z0-9-]+(?=/SKILL\.md|`)",
                        read(path),
                    )
                )
            )
            if path.endswith(".md")
            else [],
            sources=direct,
            role_sources=sorted(
                set().union(*(sources[r] for r in roles)) - set(direct) - {path}
            ),
            discovered=path not in declared,
            review_only=path in config.get("review_only", []),
        )


def search(nodes, query, role=None, source=None):
    wanted = tokens(query)
    matches = []
    for node in nodes:
        path = node["manual"]
        if role and role not in node["roles"]:
            continue
        if source and source not in node["sources"] + node["role_sources"]:
            continue
        if not wanted:
            matches.append(node)
            continue
        title = Path(path).stem
        best = None
        fence = None
        for line, raw in enumerate(read(path).splitlines(), 1):
            if raw.lstrip().startswith(("```", "~~~")):
                fence = None if fence else True
            if fence or not (line == 1 or raw.startswith("#")):
                continue
            heading = raw.lstrip("# ").strip() if raw.startswith("#") else title
            terms = tokens(heading + " " + title)
            exact = len(terms & wanted)
            semantic = len(topics(terms) & topics(wanted))
            route = len(set(node.get("topics", ())) & topics(wanted))
            score = 4 * exact + semantic + 6 * route + 2 * len(tokens(title) & wanted)
            if score and query.casefold() in heading.casefold():
                score += 3
            if score and (best is None or score > best["score"]):
                best = dict(node, line=line, heading=heading[:140], score=score)
        if best:
            matches.append(best)
    return sorted(matches, key=lambda x: (-x.get("score", 0), x["manual"]))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("query", nargs="?", default="")
    parser.add_argument("--role", choices=ROLES)
    parser.add_argument("--source", help="Exact repository-relative path")
    parser.add_argument("--limit", type=int)
    args = parser.parse_args()
    matches = search(graph(current()), args.query, args.role, args.source)
    print(
        json.dumps(
            dict(schema=1, total=len(matches), results=matches[: args.limit]),
            ensure_ascii=False,
            indent=2,
        )
    )


if __name__ == "__main__":
    main()

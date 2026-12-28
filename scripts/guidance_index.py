"""Build the handbook graph from the checked-out revision. No network or database."""

import argparse
import hashlib
from guidance_vectors import Embeddings, features, sections
import copy
import json
from pathlib import Path
import re
import subprocess

from guidance_semantic import CONFIG, ROLES, ROOT, canonical, inventory, read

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
    for path, roles in sorted(canonical(config).items()):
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


class LocalIndex:
    def __init__(self, nodes, cache=None):
        self.dense = None
        self.nodes = list(nodes)
        self.rows = []
        digest = hashlib.sha256(
            (
                read("scripts/guidance_vectors.py")
                + read("scripts/guidance_dense.py")
                + read("scripts/guidance_index.py")
            ).encode()
        )
        for node in self.nodes:
            path = node["manual"]
            body = read(path)
            digest.update(json.dumps([path, body]).encode())
            for line, title, block in sections(body):
                self.rows.append((node, line, title or Path(path).stem, block))
        self.digest = digest.hexdigest()
        if cache:
            if cache.stat().st_size > 64_000_000:
                raise ValueError("Oversized index")
            data = json.loads(cache.read_text())
            bags = data["bags"]
            if (
                data.get("schema") != 1
                or data.get("digest") != self.digest
                or len(bags) != len(self.rows)
            ):
                raise ValueError("Index and checkout differ. Rebuild the index.")
            if not all(
                isinstance(bag, dict)
                and all(
                    re.fullmatch("[0-9a-f]{16}", k) and type(n) is int and 1 <= n <= 4
                    for k, n in bag.items()
                )
                for bag in bags
            ):
                raise ValueError("Invalid index features")
        else:
            bags = [features(title + " " + block) for _, _, title, block in self.rows]
        self.model = Embeddings(bags)

    def save(self, path):
        with path.open("x", encoding="utf-8") as f:
            json.dump(
                dict(schema=1, digest=self.digest, bags=self.model.bags),
                f,
                separators=(",", ":"),
            )

    def search(self, query, role=None, source=None, hybrid=True):
        wanted = tokens(query)

        def eligible(n):
            return (not role or role in n["roles"]) and (
                not source or source in n["sources"] + n["role_sources"]
            )

        if not wanted:
            return [n for n in self.nodes if eligible(n)]
        scores = self.model.scores(features(query)) if hybrid else {}
        neural = self.dense.scores(query) if self.dense and hybrid else None
        best = {}
        for i, (node, line, heading, body) in enumerate(self.rows):
            if not eligible(node):
                continue
            path = node["manual"]
            title = Path(path).stem
            terms = tokens(heading + " " + title)
            exact = len(terms & wanted)
            semantic = len(topics(terms) & topics(wanted))
            route = len(set(node.get("topics", ())) & topics(wanted))
            lexical = 4 * exact + semantic + 6 * route + 2 * len(tokens(title) & wanted)
            phrase = query.strip().casefold()
            if lexical and phrase in heading.casefold():
                lexical += 3
            literal = hybrid and len(phrase) >= 4 and phrase in body.casefold()
            vector = scores.get(i, 0)
            cosine = neural[i] if neural is not None else None
            dense = 40 * max(0, cosine - 0.72) if cosine is not None else 0
            score = round(lexical + 20 * vector + (12 if literal else 0) + dense, 6)
            if score and score > best.get(path, {}).get("score", 0):
                best[path] = dict(
                    node,
                    line=line,
                    heading=heading[:140],
                    score=score,
                    lexical=lexical,
                    embedding=vector,
                    cosine=cosine,
                    literal=bool(literal),
                )
        return sorted(best.values(), key=lambda x: (-x["score"], x["manual"]))


def search(nodes, query, role=None, source=None):
    return LocalIndex(nodes).search(query, role, source)


def benchmark(index):
    rows = []
    for role, query, expected in json.loads(read(CONFIG))["retrieval_cases"]:

        def rank(hybrid):
            paths = [m["manual"] for m in index.search(query, role, hybrid=hybrid)]
            return paths.index(expected) + 1 if expected in paths else None

        rows.append(
            dict(
                role=role,
                query=query,
                expected=expected,
                baseline=rank(False),
                hybrid=rank(True),
            )
        )
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("query", nargs="?", default="")
    parser.add_argument("--role", choices=ROLES)
    parser.add_argument("--source", help="Exact repository-relative path")
    parser.add_argument("--limit", type=int)
    parser.add_argument("--save-index", type=Path)
    parser.add_argument(
        "--index", type=Path, help="Trusted local index for this checkout"
    )
    parser.add_argument("--benchmark", action="store_true")
    parser.add_argument(
        "--model-dir", type=Path, help="Local verified multilingual E5 weights"
    )
    parser.add_argument(
        "--vectors", type=Path, help="Trusted dense.json for the same revision"
    )
    parser.add_argument("--save-vectors", type=Path)
    args = parser.parse_args()
    if (args.vectors or args.save_vectors) and not args.model_dir:
        parser.error("--model-dir required for E5")
    index = LocalIndex(graph(current()), args.index)
    if args.model_dir:
        from guidance_dense import Encoder, corpus

        index.dense = Encoder(args.model_dir)
        if args.vectors:
            if args.vectors.stat().st_size > 64_000_000:
                raise ValueError("Oversized E5 file")
            data = json.loads(args.vectors.read_text())
        else:
            data = index.dense.build(corpus(index))
        index.dense.load(data, index.digest, len(index.rows))
        if args.save_vectors:
            with args.save_vectors.open("x") as out:
                json.dump(data, out)
    if args.save_index:
        index.save(args.save_index)
    if args.benchmark:
        print(json.dumps(benchmark(index), ensure_ascii=False))
        return
    matches = index.search(args.query, args.role, args.source)
    print(
        json.dumps(
            dict(schema=1, total=len(matches), results=matches[: args.limit]),
            ensure_ascii=False,
            indent=2,
        )
    )


if __name__ == "__main__":
    main()

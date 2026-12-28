"""Offline explicit semantic analysis. Dimensions are local contexts, not API calls."""

from collections import Counter, defaultdict
from functools import lru_cache
from pathlib import Path
import hashlib
import math
import re

# Include both directions of common operational paraphrases.
GROUPS = (
    "access login sign signin identity role permission permissions forbidden denied 403 zugriff berechtigung berechtigungen rechte anmeldung",
    "rollout deploy deployment provision release promotion ausrollen bereitstellung freigabe veröffentlichen",
    "revert rollback restore recovery undo zurücksetzen wiederherstellen rücknahme",
    "draft preview dry entwurf vorschau simulation simulieren",
    "create bootstrap setup install installation scaffold new einrichten starten aufsetzen erstellen",
    "agent agents assistant copilot claude codex skill coding agenten",
    "bill billing spend budget cost costs usage kosten verbrauch abrechnung",
    "retention cleanup purge delete remove prune löschen aufbewahrung bereinigung",
    "verify validate check checks tests testing prüfen validieren testen",
    "template schema form renderer forms formular formulare",
    "workflow workflows automation pipeline ablauf abläufe arbeitsablauf",
    "image images digest container registry artefakt abbild",
    "secret credentials credential password key passwort schlüssel zugangsdaten",
)
CONCEPT_ALIASES = {
    word: f"concept{i}" for i, group in enumerate(GROUPS) for word in group.split()
}
STOP = set(
    "a of or to in the for has your you is and with when as an on this that these those und die von der im ein wie ich das den für man only use from can are will not with all".split()
)


@lru_cache(maxsize=65536)
def key(term):
    return hashlib.blake2b(term.encode(), digest_size=8).hexdigest()


def features(text):
    raw = re.findall(r"--[a-z][a-z0-9-]+|[^\W_]{2,}", text.casefold())
    terms = Counter(w for w in raw if w not in STOP)
    for word in list(terms):
        if word in CONCEPT_ALIASES:
            terms["@" + CONCEPT_ALIASES[word]] += 2
    return {key(w): min(n, 4) for w, n in sorted(terms.items())}


def unit(values):
    norm = math.sqrt(sum(v * v for v in values.values())) or 1
    return {k: v / norm for k, v in values.items()}


class Embeddings:
    """Represent each word by the contexts that use it, with IDF weighting.

    A second sparse projection connects queries and passages via shared
    neighbours. No downloaded weights or source text are required at query time.
    """

    def __init__(self, bags):
        self.bags = bags
        counts = Counter(k for bag in bags for k in bag)
        self.idf = {
            k: 1 + math.log((1 + len(bags)) / (1 + n)) for k, n in counts.items()
        }
        self.postings = defaultdict(list)
        for i, bag in enumerate(bags):
            for k, v in self.weight(bag).items():
                self.postings[k].append((i, v))

    def weight(self, bag):
        return unit(
            {k: self.idf[k] * math.sqrt(n) for k, n in bag.items() if k in self.idf}
        )

    def embed(self, bag):
        vector = defaultdict(float)
        for term, weight in self.weight(bag).items():
            for i, value in self.postings[term]:
                vector[i] += weight * value
        return vector

    def scores(self, bag):
        direct = self.embed(bag)
        context = Counter()
        for i, score in Counter(direct).most_common(6):
            for k, v in self.bags[i].items():
                if k not in bag:
                    context[k] += score * v
        related = self.embed(dict(context.most_common(24)))
        return {
            i: round(direct.get(i, 0) + 0.22 * related.get(i, 0), 8)
            for i in sorted(direct.keys() | related.keys())
        }


def sections(body):
    heading = ""
    block = []
    start = 1
    fence = None
    for number, line in enumerate(body.splitlines(), 1):
        mark = re.match(r"^\s*(" + "~{3,}|" + chr(96) + "{3,})", line)
        if mark:
            if not fence:
                fence = mark[1]
            elif mark[1].startswith(fence) and not line.strip()[len(mark[1]) :].strip():
                fence = None
        if not fence and re.match(r"^#{1,6}\s+", line):
            if block:
                yield start, heading, "\n".join(block)
            start, heading, block = number, line.lstrip("# ").strip(), []
        block.append(line)
    if block:
        yield start, heading, "\n".join(block)


def rank_guides(question, sources):
    """Return only owner IDs to agents. Resolve text separately after selection."""
    keys = sorted(sources)
    model = Embeddings([features(sources[k]) for k in keys])
    scores = model.scores(features(question))
    terms = set(features(question))

    def score(i):
        return scores.get(i, 0) + 0.05 * len(terms.intersection(model.bags[i]))

    return [keys[i] for i in sorted(range(len(keys)), key=lambda i: -score(i))]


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
TOPIC_ALIASES = {
    word: topic
    for topic, terms in TOPICS.items()
    for word in (topic + " " + terms).split()
}


def tokens(text):
    return set(re.findall(r"[^\W_]+", text.casefold()))


def topics(terms):
    return {TOPIC_ALIASES[t] for t in terms if t in TOPIC_ALIASES}


class Retrieval:
    """Read-only ranking over (metadata, line, heading, body) rows."""

    dense = None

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

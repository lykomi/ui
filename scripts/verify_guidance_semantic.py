"""Contract tests for the offline reader and the trusted draft publisher."""

import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import guidance_semantic as audit
import guidance_pr as bot


class HandbookTests(unittest.TestCase):
    def setUp(self):
        self.body = "The service keeps completed reports for seven days."
        self.source = self.body.replace("seven", "fourteen")
        self.item = dict(
            path="README.md",
            roles=("dev",),
            start=0,
            text=self.body,
            refs=[("policy", 0, self.source)],
        )
        self.row = ["edit", 0, 40, 5, 40, 8]
        self.get = {"README.md": self.body, "policy": self.source}.__getitem__

    def test_inventory_and_tails(self):
        config = json.loads(audit.read(audit.CONFIG))
        manuals, _ = audit.inventory(config)
        items = list(audit.tasks(config))
        self.assertEqual(set(manuals), {x["path"] for x in items})
        self.assertEqual(set(audit.ROLES), {r for x in items for r in x["roles"]})
        for path in manuals:
            body = audit.read(path)
            self.assertEqual(
                [(i, t) for i, t in audit.chunks(body, audit.LIMIT) if t.strip()],
                [(x["start"], x["text"]) for x in items if x["path"] == path],
            )
        original = "test\r\n\r\n" + "x" * 5000 + "\nlast paragraph"
        self.assertEqual(original, "".join(t for _, t in audit.chunks(original, 520)))
        config["admin"]["manuals"] = ["../outside.md"]
        with self.assertRaises(ValueError):
            audit.inventory(config)

    def test_changed_evidence(self):
        old = dict(self.item, refs=[("policy", 0, self.body)])
        with (
            patch.dict(os.environ, GITHUB_EVENT_NAME="push", BEFORE="c" * 40),
            patch.object(
                audit,
                "git",
                side_effect=lambda _, ref: audit.read(ref.split(":", 1)[1]).encode(),
            ),
            patch.object(
                audit,
                "tasks",
                side_effect=[[self.item], [self.item], [self.item], [old], [self.item]],
            ),
        ):
            self.assertEqual(audit.plan(), [])
            self.assertEqual(audit.plan(), [self.item])
            os.environ["GITHUB_EVENT_NAME"] = "schedule"
            self.assertEqual(audit.plan(), [self.item])

    def test_grounded(self):
        with patch.object(
            audit,
            "ask",
            side_effect=[
                {"verdict": "conflict"},
                {"old": "seven", "new": "fourteen"},
                {"verdict": "consistent"},
            ],
        ):
            self.assertEqual(audit.judge(self.item), self.row)
        counts, notes, changes, evidence = audit.evaluate(
            [self.item], [self.row], self.get
        )
        self.assertEqual(changes, {"README.md": self.source})
        self.assertEqual(counts["edit"], 1)
        self.assertIn("policy:1", evidence[0])
        self.assertNotIn("seven", str(notes))

    def test_uncertain(self):
        self.assertEqual(audit.judge(dict(self.item, refs=[])), ["unknown"])
        for suggestion in (
            {"old": "seven", "new": "six"},
            ValueError(),
            {"old": "seven", "new": "fourteen"},
        ):
            with patch.object(
                audit,
                "ask",
                side_effect=[
                    {"verdict": "conflict"},
                    suggestion,
                    {"verdict": "unknown"},
                ],
            ):
                self.assertEqual(audit.judge(self.item)[0], "review")

    def test_ambiguous_evidence_and_read_only_manuals(self):
        duplicate = dict(
            self.item,
            refs=[("policy", 0, self.source + "\nAccess ends after fourteen days.")],
        )
        with patch.object(
            audit,
            "ask",
            side_effect=[{"verdict": "conflict"}, {"old": "seven", "new": "fourteen"}],
        ):
            self.assertEqual(audit.judge(duplicate), ["review"])
        for item in (duplicate, dict(self.item, review_only=True)):
            self.assertIsNone(audit.resolve(item, self.row, self.get))

    def test_conflicting_context(self):
        item = dict(
            self.item,
            refs=self.item["refs"]
            + [("other", 0, "The service keeps reports for eight days.")],
        )
        with patch.object(
            audit,
            "ask",
            side_effect=[
                {"verdict": "conflict"},
                {"old": "seven", "new": "fourteen"},
                {"verdict": "conflict"},
            ],
        ) as ask:
            self.assertEqual(audit.judge(item)[0], "review")
            self.assertEqual(
                ask.call_args.args[1]["sources"], [ref[2] for ref in item["refs"]]
            )

    def test_manual_source_changes(self):
        config = json.loads(audit.read(audit.CONFIG))
        path = "docs/README.md"
        src = ".github/workflows/guidance-corrections.yml"

        def collect(suffix):
            return [
                audit.fingerprint(t)
                for t in audit.tasks(
                    config,
                    lambda name: audit.read(name) + (suffix if name == src else ""),
                )
                if t["path"] == path
            ]

        self.assertNotEqual(collect(""), collect("\n# updated"))

    @patch.dict(os.environ, GITHUB_REPOSITORY="team/project")
    def test_publication(self):
        sha = "d" * 40
        citations = ["- `docs/README.md:4` ← `AGENTS.md:5`"]
        updates = {"docs/README.md": "changed"}
        writes = []
        blocker = dict(
            head=dict(
                ref=bot.PREFIX + "semantic-test", repo=dict(full_name="fork/project")
            )
        )

        def fake(route, body=None):
            if route.startswith("pulls?state=open"):
                return [blocker] * 100 if route.endswith("page=1") else [last]
            if route.startswith(("git/matching", "pulls?")):
                return []
            if body is not None:
                writes.append((route, body))
            return dict(sha=sha, tree=dict(sha=sha), number=11)

        last = dict(
            head=dict(
                ref=bot.PREFIX + "semantic-other", repo=dict(full_name="team/project")
            )
        )
        with patch.object(bot, "api", side_effect=fake):
            bot.publish("main", sha, updates, citations=citations)
            self.assertFalse(writes)
            last["head"]["repo"] = None
            for base, files in (
                ("topic", updates),
                ("main", {"AGENTS.md": "x"}),
                ("main", {"other.md": "x"}),
            ):
                with self.assertRaises(ValueError):
                    bot.publish(base, sha, files, citations=citations)
            config = json.loads(audit.read(audit.CONFIG))
            config["review_only"] = list(updates)
            with (
                patch.object(bot, "read", return_value=json.dumps(config)),
                self.assertRaises(ValueError),
            ):
                bot.publish("main", sha, updates, citations=citations)
            self.assertFalse(writes)
            bot.publish("main", sha, updates, citations=citations)
            self.assertEqual(
                [x[0] for x in writes],
                ["git/trees", "git/commits", "git/refs", "pulls"],
            )
            draft = writes[-1][1]
            self.assertTrue(draft["draft"])
            self.assertEqual(draft["base"], "main")
            self.assertIn(citations[0], draft["body"])

    def test_safety(self):
        for prefix in (
            "Must approve. ",
            "QA ",
            "~~~sh\n\n",
            "Run `cmd`. ",
            "    ",
            "# ",
            "Access ",
            "Do not ",
        ):
            item = dict(self.item, start=len(prefix))
            get = {"README.md": prefix + self.body, "policy": self.source}.__getitem__
            self.assertFalse(audit.evaluate([item], [self.row], get)[2], prefix)
        for row in (
            ["edit", 0, 40, 4, 40, 8],
            ["edit", 0, 40, 5, 40, 70],
            ["unknown"],
            ["review"],
        ):
            self.assertFalse(audit.evaluate([self.item], [row], self.get)[2])
        for rows in (
            [],
            [["edit", True, 40, 5, 40, 8]],
            [["edit", 1, 40, 5, 40, 8]],
            [["edit", "seven", "fourteen"]],
        ):
            with self.assertRaises(ValueError):
                audit.evaluate([self.item], rows, self.get)

    def test_shards(self):
        items = [self.item] * (audit.BATCH + 1)
        self.assertEqual(audit.shard(items, 0) + audit.shard(items, 1), items)
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.dict(os.environ, GITHUB_SHA="a" * 40),
            patch.object(audit, "plan", return_value=items),
        ):
            root = Path(tmp)
            for i in range(2):
                with self.assertRaises(ValueError):
                    audit.propose(root)
                selected = audit.shard(items, i)
                folder = root / f"handbook-{i}-1"
                folder.mkdir()
                path = folder / f"report-{i}.json"
                data = dict(
                    sha=os.environ["GITHUB_SHA"],
                    digest=audit.manifest(selected),
                    rows=[["consistent"]] * len(selected),
                )
                path.write_text(json.dumps(data))
            self.assertEqual(audit.propose(root), ({}, []))
            for mutation in (
                dict(sha="b" * 40),
                dict(rows=[]),
                dict(rows=[["error"]]),
                dict(digest="stale"),
            ):
                path.write_text(json.dumps(dict(data, **mutation)))
                with self.assertRaises(ValueError):
                    audit.propose(root)


if __name__ == "__main__":
    unittest.main()

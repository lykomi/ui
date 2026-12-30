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

    def test_protected_conflicts_keep_the_verdict_without_rewriting(self):
        for body, start, read_only in [
            ("Never delete this.\n" + self.body, 19, False),
            ("```sh\n" + self.body, 6, False),
            (self.body, 0, True),
            ("# Heading\n\n- item", 0, False),
        ]:
            item = dict(
                self.item, start=start, text=body[start:], review_only=read_only
            )
            payload = next(audit.worker_input([item], lambda _: body))
            self.assertNotIn("protected_only", item)
            with (
                patch.object(audit, "classify", return_value="conflict") as check,
                patch.object(audit, "ask", side_effect=AssertionError),
            ):
                self.assertEqual(audit.judge(payload), ["review"])
                check.assert_called_once()
        mixed = "# Heading\n\n" + self.body
        item = dict(self.item, text=mixed)
        self.assertFalse(
            next(audit.worker_input([item], lambda _: mixed))["protected_only"]
        )
        self.assertFalse(
            next(audit.worker_input([self.item], self.get))["protected_only"]
        )

    def test_extra_locations_never_promote_uncertain_claims(self):
        item = dict(
            self.item,
            text="Deploy --check --absent",
            source_revisions={"config": "digest"},
        )
        files = {
            "README.md": item["text"],
            "policy": self.source,
            "config": "first\n--check\n--check",
        }
        (group,) = audit.review_queue([item], [["unknown"]], files.__getitem__)
        (hit,) = group["occurrences"]
        self.assertEqual(hit["additional_locations"], [("config", 2)])
        self.assertEqual(hit["unmatched_identifiers"], 1)
        self.assertEqual(group["status"], "unknown")
        self.assertEqual(hit["evidence"], "missing-identifier")
        self.assertNotIn("--absent", json.dumps(group))
        files["other.py"] = "--absent"
        others = [
            dict(source_revisions={"other.py": "digest", "excluded.md": "digest"})
        ]
        (group,) = audit.review_queue(
            [item], [["unknown"]], files.__getitem__, inventory_items=others
        )
        (hit,) = group["occurrences"]
        self.assertEqual(hit["related_locations"], [("other.py", 1)])
        self.assertEqual(hit["additional_locations"], [("config", 2)])
        self.assertEqual(hit["unmatched_identifiers"], 0)
        self.assertEqual(group["status"], "unknown")

    def test_inventory_and_tails(self):
        config = json.loads(audit.read(audit.CONFIG))
        manuals = audit.canonical(config)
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
                side_effect=lambda op, *args: b""
                if op == "ls-tree"
                else audit.read(args[0].split(":", 1)[1]).encode(),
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
                {"verdict": "conflict"},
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

    def test_discovery_and_navigation(self):
        import guidance_index as index

        config = json.loads(audit.read(audit.CONFIG))
        new = "docs/ACCESS_OPERATIONS.md"
        names = [
            new,
            "docs/plans/previous.md",
            "docs/work-plan.md",
            "docs/PLANS.md",
            "docs/example.plans.md",
            "docs/example.migrations.md",
            "docs/MIGRATIONS.md",
            "docs/ARCHIVES.md",
            "docs/dev-roadmaps.md",
            "docs/product-changelogs.md",
            "docs/SKILL.md",
            "environments/qm/README.md",
        ]
        augmented = index.discover(config, names)
        self.assertEqual(
            set(audit.inventory(augmented)[0]) - set(audit.inventory(config)[0]), {new}
        )
        self.assertIn(new, augmented["review_only"])
        with patch.object(
            index,
            "read",
            side_effect=lambda file: "# Permissions"
            if file == new
            else audit.read(file),
        ):
            self.assertEqual(
                index.search(
                    [dict(manual=new, roles=["admin"])], "Berechtigungen", "admin"
                )[0]["line"],
                1,
            )
        self.assertTrue(
            any(
                x["manual"] == "docs/README.md"
                for x in index.search(
                    index.graph(config),
                    "",
                    source=".github/workflows/guidance-corrections.yml",
                )
            )
        )
        # Discovered pages participate even if no editor bound a source yet.
        full = list(audit.tasks(index.current()))
        self.assertTrue(full)
        self.assertTrue(all(x["path"] != r[0] for x in full for r in x["refs"]))

    def test_draft_outcomes(self):
        repo = "org/repo"
        head = dict(ref=bot.PREFIX + "semantic-" + "c" * 40, repo=dict(full_name=repo))
        pr = dict(user=dict(id=41898282), state="closed", merged_at=None, head=head)
        with (
            patch.dict(os.environ, GITHUB_REPOSITORY=repo),
            patch.object(
                bot,
                "api",
                return_value=[
                    pr,
                    dict(pr, merged_at="done"),
                    dict(pr, state="open"),
                    dict(pr, user=dict(id=1)),
                    dict(pr, head=dict(head, repo=None)),
                ],
            ),
        ):
            self.assertEqual(bot.outcomes(), [1, 1, 1])

    def test_publish_counts_without_path_or_text(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            data = [self.item]
            with (
                patch.dict(
                    os.environ,
                    GITHUB_RUN_ATTEMPT="1",
                    GITHUB_OUTPUT=str(root / "out"),
                    RUNNER_TEMP=tmp,
                    GITHUB_STEP_SUMMARY=str(root / "summary"),
                ),
                patch.object(audit, "selection", return_value=(data, data)),
                patch.object(
                    audit,
                    "collect",
                    return_value=(
                        [["consistent"]],
                        dict(consistent=1, unknown=0, review=0, edit=0),
                        {},
                        [],
                    ),
                ),
                patch.object(bot, "outcomes", return_value=[0, 0, 0]),
            ):
                self.assertEqual(bot.receipt(root), ({}, []))
                self.assertEqual(
                    (root / "out").read_text().strip(),
                    "receipt=manual-v1-1-1-1-1-0-0-0-0-0-0-0-0-0-0-0-0-1",
                )

    def test_cited_source_must_pass_countercheck(self):
        with patch.object(
            audit,
            "ask",
            side_effect=[
                {"verdict": "conflict"},
                {"old": "seven", "new": "fourteen"},
                {"verdict": "consistent"},
                {"verdict": "unknown"},
            ],
        ):
            self.assertEqual(audit.judge(self.item)[0], "review")

    def test_local_retrieval(self):
        import guidance_index as index
        import guidance_vectors as vectors

        model = vectors.Embeddings(
            [
                vectors.features("tulip garden"),
                vectors.features("orchid garden"),
                vectors.features("plane flight"),
            ]
        )
        scores = model.scores(vectors.features("tulip"))
        self.assertGreater(scores[0], scores[1])
        self.assertGreater(scores[1], scores.get(2, 0))
        nodes = list(index.graph(index.current()))
        local = index.LocalIndex(nodes)
        checks = index.benchmark(local)
        self.assertEqual({q["role"] for q in checks}, set(audit.ROLES))
        self.assertTrue(all(0 < (q["hybrid"] or 99) <= 3 for q in checks), checks)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "index.json"
            local.save(path)
            self.assertEqual(checks, index.benchmark(index.LocalIndex(nodes, path)))
            with self.assertRaises(ValueError):
                index.LocalIndex(nodes[:-1], path)
            with self.assertRaises(FileExistsError):
                local.save(path)

    def test_generated_sections(self):
        config = json.loads(audit.read(audit.CONFIG))
        config["dev"].setdefault("manuals", []).extend(
            ["docs/Example.md", "docs/Mirror.md"]
        )
        config["generated_sections"] = {
            "docs/Mirror.md": ["docs/Example.md", "## Start"]
        }
        docs = {
            "docs/Example.md": "before\n## Start",
            "docs/Mirror.md": "<!-- Generated from docs/Example.md; do not edit. -->\n\n## Start",
        }
        self.assertNotIn("docs/Mirror.md", audit.canonical(config, docs.__getitem__))
        docs["docs/Mirror.md"] += "!"
        with self.assertRaises(ValueError):
            audit.canonical(config, docs.__getitem__)

    def test_queue_keeps_every_reference(self):
        groups = audit.review_queue(
            [self.item] * 3, [["review"], ["review"], ["unknown"]], self.get
        )
        self.assertEqual([len(g["occurrences"]) for g in groups], [2, 1])
        self.assertNotIn("seven", json.dumps(groups))
        self.assertNotIn("fourteen", json.dumps(groups))

    def test_context_aliases_are_independent_of_heading_topics(self):
        from guidance_vectors import features, topics

        for left, right in [
            ("restore", "rollback"),
            ("secret", "credentials"),
            ("403", "Berechtigung"),
            ("workflow", "Ablauf"),
        ]:
            self.assertTrue(features(left).keys() & features(right).keys())
        self.assertEqual(topics({"rollback"}), {"deploy"})

    def test_keep_only_direct_flag_and_an_independent_owner(self):
        names = {"--no-prune"}
        flag = ("cli.py", 520, "--no-prune")
        second = ("policy", 0, "review")
        noise = [("cli.py", i, "other topic") for i in range(3)]
        for hits in [
            noise + [second, flag],
            noise[:2] + [flag, second],
            noise + [flag, second],
        ]:
            evidence = audit.choose_evidence(hits, names)
            self.assertIn(flag, evidence)
            self.assertIn(second, evidence)
            self.assertEqual(len(set(evidence)), 3)
        self.assertEqual(audit.choose_evidence([], names), [])

    def test_exact_section_duplicates_keep_both_owners(self):
        with patch.object(audit, "read", return_value="# Preview\n" + "word " * 90):
            groups = audit.shared_sections([dict(path="a.md"), dict(path="b.md")])
        self.assertEqual(groups[0]["locations"], [["a.md", 1], ["b.md", 1]])
        self.assertNotIn("word", json.dumps(groups))

    def test_operating_contract(self):
        import yaml
        import shlex

        config = json.loads(audit.read(audit.CONFIG))
        source, fields = config["operating_contract"]
        self.assertTrue(fields)
        self.assertTrue(
            source.startswith(".github/workflows/") or source == "app-targets.json"
        )
        data = yaml.load(audit.read(source), Loader=yaml.BaseLoader)
        for key, expected in fields.items():
            value = data
            for part in key.split("."):
                value = value[part]
            self.assertEqual(
                value, expected, f"Review {source} {key} and its procedure"
            )
        for path in audit.canonical(config):
            for line, raw in enumerate(audit.read(path).splitlines(), 1):
                if not raw.strip().startswith("lykomi app apply ") or "[--" in raw:
                    continue
                args = shlex.split(raw, comments=True)[3:]
                where = f"{path}:{line}"
                self.assertIn("--no-prune", args, where)
                self.assertFalse(
                    {"--force", "--prune-plan", "--all", "--prune"}.intersection(args),
                    where,
                )
                self.assertNotEqual("--publish" in args, "--no-publish" in args, where)
                self.assertTrue(
                    "--local" in args
                    or (
                        "-e" in args
                        and args.index("-e") + 1 < len(args)
                        and not args[args.index("-e") + 1].startswith("-")
                    ),
                    where,
                )
                if "--publish" in args:
                    self.assertIn("--dry-run", args, where)

    def test_triage_preserves_uncertainty(self):
        for term in (
            "admin",
            "ACL",
            "manage_permissions",
            "uninstall",
            "--reset",
            "confirm_write",
        ):
            self.assertEqual(
                audit.triage(dict(self.item, text=term), "unknown")["priority"],
                "P1",
                term,
            )
        item = dict(
            self.item, text="Grant permissions before production deploy", refs=[]
        )
        self.assertEqual(audit.triage(item, "unknown")["evidence"], "missing-source")
        self.assertEqual(audit.triage(item, "unknown")["priority"], "P1")
        self.assertEqual(audit.triage(self.item, "unknown")["priority"], "P2")
        groups = audit.review_queue(
            [self.item, item], [["unknown"], ["review"]], self.get
        )
        self.assertEqual(groups[0]["priority"], "P0")
        self.assertEqual(groups[0]["status"], "review")
        self.assertEqual(groups[0]["occurrences"][0]["risks"], ["access", "release"])
        self.assertNotIn("Grant", json.dumps(groups))

    def test_scoped_navigation(self):
        import guidance_index as index

        config = index.current()
        nodes = list(index.graph(config))
        for query, topic in [
            ("Berechtigungen", "access"),
            ("Ausrollen", "deploy"),
            ("Einrichten", "setup"),
        ]:
            matches = index.search(nodes, query)
            self.assertTrue(any(topic in n["topics"] for n in matches[:3]), query)
        self.assertTrue(all(node["instructions"][0] == "AGENTS.md" for node in nodes))

    def test_test_selection_examples(self):
        import re

        table = audit.ROOT / "apps/spaces/docs/TEST_SELECTION.md"
        if not table.exists():
            return
        names = set(re.findall(r"(?<![\w/])tests/[\w./-]+\.py", table.read_text()))
        self.assertTrue(names)
        for path in sorted(names):
            self.assertTrue((table.parent.parent / path).is_file(), path)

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

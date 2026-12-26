"""Offline behavior checks for the maintenance workflow."""

import copy
import json
import os
import unittest
from unittest.mock import patch
import guidance_pr as bot
import guidance_sync as sync


class GuidanceTests(unittest.TestCase):
    def setUp(self):
        self.config = json.loads(sync.read("scripts/guidance_sources.json"))

    def test_role_sources(self):
        for role in sync.ROLES:
            data = self.config[role]
            for name in [
                data["guide"],
                *data["sources"],
                *data["policy"],
                *data["related"],
            ]:
                with self.subTest(role=role, name=name):
                    self.assertTrue(sync.read(name))

    def test_live_examples(self):
        for role in sync.ROLES:
            data = self.config[role]
            with self.subTest(role=role):
                live = "\n".join(
                    sync.interface(n, sync.read(n)) for n in data["sources"]
                )
                for fact in data["required"]:
                    self.assertIn(sync.label(fact), live)
                self.assertIn(data["required"][0], sync.read(data["example"]))
                self.assertIn(
                    "OPERATING_REFERENCE.md#" + role, sync.read(data["example"])
                )

    def test_candidate_blobs_without_checkout(self):
        import tempfile
        from pathlib import Path

        with tempfile.TemporaryDirectory() as work:
            root = Path(work).resolve()
            files = {
                "scripts/guidance_sources.json",
                "scripts/guidance_sync.py",
                "AGENTS.md",
            }
            for role in sync.ROLES:
                files.update(self.config[role]["sources"])
                files.add(self.config[role]["guide"])
            for name in files:
                dest = root / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_text(sync.read(name))
            with patch.object(sync, "ROOT", root):
                sync.git("init", "-q")
                sync.git("add", ".")
                tree = sync.git("write-tree").strip()
                updates = bot.changes(tree)
                self.assertIn(sync.REFERENCE, updates)
                self.assertIn(".agents/" + sync.SKILL, updates)
                for name, body in updates.items():
                    dest = root / name
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    dest.write_text(body)
                sync.git("add", ".")
                clean = sync.git("write-tree").strip()
                (root / "AGENTS.md").write_text("different working tree")
                self.assertEqual(bot.changes(clean), {})
                for source, targets in self.config.get("copies", {}).items():
                    path = source + "new/SKILL.md"
                    dest = root / path
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    dest.write_text("new canonical skill")
                    sync.git("add", path)
                    new = sync.git("write-tree").strip()
                    sync.git("read-tree", clean)
                    self.assertEqual(
                        bot.changes(new),
                        {t + "new/SKILL.md": "new canonical skill" for t in targets},
                    )

    def test_change_inputs(self):
        job = """on:
  workflow_dispatch:
    inputs:
      operation:
        type: choice
        required: true
        options: [check, plan]
        default: check
      token:
        default: never-include
"""
        spec = sync.workflow(job)
        self.assertIn("default `check`", spec)
        self.assertNotIn("never-include", spec)
        self.assertNotEqual(spec, sync.workflow(job.replace("plan", "prepare")))

    def test_changed_roles(self):
        body = 'BUILT_IN_ROLES: dict = {"reader":{"read"}}\nGLOBAL_ROLE_ACTIONS: dict = {"admin":{"manage"}}'
        self.assertNotEqual(
            sync.roles(body), sync.roles(body.replace('"read"', '"view"'))
        )
        with self.assertRaises(ValueError):
            sync.roles(body.replace('{"read"}', "danger()"))

    def test_idempotent(self):
        initial = sync.outputs(self.config, sync.read)

        def get(name):
            return initial[name] if name in initial else sync.read(name)

        self.assertFalse(sync.plan(self.config, [], get))
        for name in initial:
            self.assertEqual(
                list(
                    sync.plan(
                        self.config,
                        [],
                        lambda n: get(n).replace("Consult the", "Use the")
                        if n == name == "AGENTS.md"
                        else "stale"
                        if n == name
                        else get(n),
                    )
                ),
                [name],
            )

    def test_procedure_gate(self):
        for role in sync.ROLES:
            data = self.config[role]
            with patch.object(sync, "git", return_value="\n".join(data["policy"])):
                self.assertTrue(
                    any(
                        x.startswith(role + " ")
                        for x in sync.check_policy(self.config, "base")
                    )
                )
            with patch.object(
                sync, "git", return_value="\n".join([data["guide"], *data["policy"]])
            ):
                self.assertFalse(
                    any(
                        x.startswith(role + " ")
                        for x in sync.check_policy(self.config, "base")
                    )
                )

    def test_mirror(self):
        config = {"copies": {"src/": ["copy/"]}}
        self.assertEqual(
            list(sync.mirrors(config, ["src/name/SKILL.md", "other"])),
            [("src/name/SKILL.md", "copy/name/SKILL.md")],
        )

    def test_skill_removal_and_rename(self):
        config = {**self.config, "copies": {"src/": ["copy/"]}}
        for files in (["copy/old/SKILL.md"], ["src/new/SKILL.md", "copy/old/SKILL.md"]):
            with self.assertRaisesRegex(ValueError, "orphan"):
                list(sync.mirrors(config, files))
        with self.assertRaisesRegex(ValueError, "Empty"):
            sync.plan(config, ["src/new/SKILL.md"], sync.read)

    def test_refuse_fork_and_stale(self):
        run = dict(
            event="pull_request",
            head_repository=dict(full_name="a/b"),
            path=".github/workflows/guidance-impact.yml",
            pull_requests=[dict(number=1)],
            head_sha="1" * 40,
        )
        pr = dict(
            state="open",
            base=dict(ref="main"),
            head=dict(repo=run["head_repository"], ref="work", sha=run["head_sha"]),
        )
        with patch.object(bot, "api", return_value=pr):
            self.assertEqual(
                bot.target({"workflow_run": run}, "a/b", "main"), ("work", "1" * 40)
            )
            self.assertIsNone(bot.target({"workflow_run": run}, "other", "main"))
            old = copy.deepcopy(run)
            old["head_sha"] = "2" * 40
            self.assertIsNone(bot.target({"workflow_run": old}, "a/b", "main"))

    @patch.dict(os.environ, GITHUB_REPOSITORY="a/b")
    def test_draft_only(self):
        sha = "1" * 40
        recorded = []

        def fake(route, body=None):
            if route.startswith(("git/matching", "pulls?")):
                return []
            if body is not None:
                recorded.append((route, body))
            return dict(sha=sha, tree=dict(sha=sha), number=12)

        with patch.object(bot, "api", side_effect=fake):
            bot.publish("work", sha, {sync.REFERENCE: "updated"})
            self.assertEqual(
                [x[0] for x in recorded],
                ["git/trees", "git/commits", "git/refs", "pulls"],
            )
            self.assertTrue(recorded[-1][1]["draft"])
            self.assertEqual(recorded[-1][1]["base"], "work")
            recorded.clear()
            with self.assertRaises(ValueError):
                bot.publish("work", sha, {"src/main.py": "x"})
            self.assertFalse(recorded)
        with patch.object(bot, "api", return_value=[{}]) as api:
            bot.publish("work", sha, {sync.REFERENCE: "updated"})
            api.assert_called_once()


if __name__ == "__main__":
    unittest.main()

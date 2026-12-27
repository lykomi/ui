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
                "scripts/guidance_prose.py",
                "AGENTS.md",
            }
            for role in sync.ROLES:
                files.update(self.config[role]["sources"])
                files.add(self.config[role]["guide"])
            for _, manual, source, *_ in self.config["prose"]:
                files.update([manual, source])
            for name in files:
                dest = root / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_text(sync.read(name))
            with patch.object(sync, "ROOT", root):
                sync.git("init", "-q")
                sync.git("add", ".")
                tree = sync.git("write-tree").strip()
                # Exercise the actual Git-blob reader on stale prose, even on a clean main.
                _, manual, _, _, left, right = self.config["prose"][0]
                body = sync.read(manual)
                a = body.index(left) + len(left)
                b = body.index(right, a)
                (root / manual).write_text(body[:a] + "STALE" + body[b:])
                sync.git("add", manual)
                tree = sync.git("write-tree").strip()
                updates = bot.changes(tree)
                self.assertIn(manual, updates)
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

    def test_repair_authored_sentences(self):
        from guidance_prose import revise

        for rule in self.config["prose"]:
            role, path, source, field, left, right = rule
            with self.subTest(role=role, path=path):
                original = revise(self.config, sync.read).get(path, sync.read(path))
                a = original.index(left) + len(left)
                b = original.index(right, a)
                dirty = (
                    original[:a]
                    + (
                        "pnpm@0.0.0"
                        if field == "packageManager"
                        else "`stale`"
                        if field.startswith("choices.")
                        or field
                        in {"required_inputs", "GLOBAL_ROLE_ACTIONS", "BUILT_IN_ROLES"}
                        else "stale"
                    )
                    + original[b:]
                )

                def get(p):
                    return dirty if p == path else sync.read(p)

                self.assertEqual(revise(self.config, get)[path], original)
                with self.assertRaises(ValueError):
                    revise(
                        self.config,
                        lambda p: dirty + dirty if p == path else sync.read(p),
                    )

    def test_changed_evidence(self):
        from guidance_prose import revise

        config = {
            "prose": [
                [
                    "admin",
                    "docs/README.md",
                    "form.yml",
                    "required_inputs",
                    "Form needs ",
                    ".",
                ]
            ]
        }
        files = {
            "docs/README.md": "Before. Form needs `name`. After.",
            "form.yml": "on: {workflow_dispatch: {inputs: {name: {required: true}, extra: {required: true}, other: {required: false}}}}",
        }
        self.assertEqual(
            revise(config, files.get),
            {"docs/README.md": "Before. Form needs `name`, `extra`. After."},
        )
        files["form.yml"] = files["form.yml"].replace("extra", "bad.key")
        with self.assertRaises(ValueError):
            revise(config, files.get)

    def test_reworded_claims_and_unsafe_replacements(self):
        from guidance_prose import revise

        left, right = "<!-- fact:mode -->", "<!-- /fact:mode -->"
        config = {
            "prose": [["deploy", "README.md", "form.yml", "choices.mode", left, right]]
        }
        body = f"An editor changed this sentence. {left}`old`{right} needs approval."
        files = {
            "README.md": body,
            "form.yml": "on: {workflow_dispatch: {inputs: {mode: {type: choice, options: [plan, apply], default: plan}}}}",
        }
        self.assertEqual(
            revise(config, files.get)["README.md"],
            body.replace("`old`", "`plan`, `apply`"),
        )
        for bad in (
            body + right,
            body.replace(right, ""),
            body.replace("`old`", "keep this paragraph"),
        ):
            with self.assertRaises(ValueError):
                revise(config, {**files, "README.md": bad}.get)
        for bad in ("plan", "bad.key", "bad value"):
            with self.assertRaises(ValueError):
                revise(
                    config,
                    {**files, "form.yml": files["form.yml"].replace("apply", bad)}.get,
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
        from guidance_prose import revise

        normalized = revise(self.config, sync.read)
        initial = sync.outputs(self.config, sync.read)

        def get(name):
            return (
                initial[name]
                if name in initial
                else normalized.get(name, sync.read(name))
            )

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

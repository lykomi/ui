"""Portable session regressions. Use synthetic PR bodies and receipts only."""

import datetime as dt
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
import guidance_session as session


class SessionChecks(unittest.TestCase):
    def setUp(self):
        self.queue = {
            "schema": 1,
            "revision": "a" * 40,
            "groups": [
                dict(
                    id="b" * 64,
                    occurrences=[
                        dict(
                            priority=p,
                            manual="guide.md",
                            line=i,
                            sources=[["source.py", i]],
                            evidence="possible-contradiction",
                        )
                        for i, p in enumerate(["P0", "P1", "P2"], 1)
                    ],
                )
            ],
        }
        self.note = "Guidance review: Checked the changed role with a denied request and updated the skill."
        self.reason = "Guidance unchanged: The refactor preserves all documented public behavior and permissions."

    def test_startup_contract(self):
        root = Path(__file__).resolve().parents[1]
        for name in (".codex/hooks.json", ".claude/settings.json"):
            handlers = session.load(root / name)["hooks"]["SessionStart"]
            commands = [
                h["command"]
                for entry in handlers
                if not entry.get("matcher")
                for h in entry["hooks"]
                if "LYKOMI session." in h.get("command", "")
            ]
            self.assertEqual(len(commands), 1)
            self.assertTrue(commands[0].startswith('python3 -I -S -c "'))
            self.assertIn("SessionStart", commands[0])
            self.assertIn("finalize", commands[0])

    def test_offline_handbook_commands(self):
        """Check the documented commands without reading real receipts or contacting GitHub."""
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            scripts = root / "scripts"
            scripts.mkdir()
            reader = scripts / "guidance_session.py"
            reader.write_bytes(Path(session.__file__).read_bytes())
            queue = root / "review-queue.json"
            queue.write_text(json.dumps(self.queue))
            subprocess.run(["git", "init", "-q"], cwd=root, check=True)

            def run(*args, expected=0):
                result = subprocess.run(
                    [sys.executable, "-IB", str(reader), *args],
                    cwd=root,
                    capture_output=True,
                    text=True,
                    timeout=15,
                )
                self.assertEqual(result.returncode, expected, result.stderr)
                return result

            self.assertIn(
                "Provide --queue or --github", run("backlog", expected=2).stderr
            )
            audit = json.loads(run("backlog", "--queue", str(queue)).stdout)
            self.assertEqual(audit["counts"], {"P0": 1, "P1": 1})
            self.assertEqual(
                [x["text_state"] for x in audit["findings"]], ["missing"] * 2
            )
            self.assertEqual(audit["receipt"], {})
            config = {
                role: dict(guide="guide.md", policy=[], sources=[])
                for role in session.ROLES
            }
            config["handbook_sources"] = {}
            (scripts / "guidance_sources.json").write_text(json.dumps(config))
            for options, loaded in (([], False), (["--queue", str(queue)], True)):
                plan = json.loads(
                    run("context", "--paths", "guide.md", *options).stdout
                )
                self.assertIs(plan["summary"]["queue_loaded"], loaded)
                self.assertEqual(plan["summary"]["matched"], 2 if loaded else 0)

            guide = root / "guide.md"
            guide.write_text("before\n")
            subprocess.run(["git", "add", "guide.md", "scripts"], cwd=root, check=True)
            subprocess.run(
                [
                    "git",
                    "-c",
                    "user.name=Test",
                    "-c",
                    "user.email=test@example.invalid",
                    "-c",
                    "commit.gpgsign=false",
                    "commit",
                    "-qm",
                    "fixture",
                ],
                cwd=root,
                check=True,
            )
            guide.write_text("after\n")
            body = root / "pr.md"
            body.write_text(self.note)
            args = ["--base", "HEAD", "--body-file", str(body)]
            for phase in ("verify", "finalize"):
                failed = json.loads(run(phase, *args, expected=1).stdout)
                self.assertTrue(
                    any("Guidance fallback:" in e for e in failed["errors"])
                )
            body.write_text(
                self.note
                + "\nGuidance fallback: Compared the revised instructions with the local implementation."
            )
            ready = json.loads(run("finalize", *args).stdout)
            self.assertEqual(ready["state"], "ready-for-review")
            self.assertFalse(ready["summary"]["queue_loaded"])

    def test_scoped_queue(self):
        self.assertFalse(session.matches(self.queue, {"else.py"}))
        hits = session.matches(self.queue, {"source.py"}, {"source.py": [(1, 1)]})
        self.assertEqual(
            [(i["priority"], i["direct"]) for i in hits], [("P0", True), ("P1", False)]
        )
        self.assertNotEqual(hits[0]["id"], hits[1]["id"])

    def test_review_and_fallback(self):
        p = dict(
            owners={"code": ["doc"]},
            changed=["code"],
            summary={"queue_loaded": False},
            findings=[],
        )
        self.assertTrue(session.evaluate(p, self.reason))
        p["summary"]["queue_loaded"] = True
        self.assertTrue(session.evaluate(p, "<!-- " + self.reason + " -->"))
        self.assertTrue(session.evaluate(p, self.note))
        self.assertFalse(session.evaluate(p, self.reason))
        p["changed"].append("doc")
        self.assertFalse(session.evaluate(p, self.note))

    def test_actual_diff_and_findings(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()

            def git(*args):
                subprocess.run(
                    ["git", "-C", str(root), *args], check=True, capture_output=True
                )

            git("init", "-q")
            (root / "scripts").mkdir()
            cfg = {"handbook_sources": {"guide.md": ["source.py"]}}
            for r in session.ROLES:
                cfg[r] = dict(guide="guide.md", sources=[], policy=[])
            path = root / "scripts/guidance_sources.json"
            path.write_text(json.dumps(cfg))
            (root / "source.py").write_text("one\ntwo\n")
            (root / "guide.md").write_text("first\nsecond\n")
            (root / "AGENTS.md").write_text("local")
            git("add", ".")
            git(
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.invalid",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "-qm",
                "fixture",
            )
            first = self.queue["groups"][0]["occurrences"][0]
            first.update(start=0, length=12, end_line=2)
            self.queue["groups"][0]["id"] = session.hashlib.sha256(
                b"first\nsecond"
            ).hexdigest()
            audit = session.backlog(root, self.queue)
            self.assertEqual(audit["counts"], {"P0": 1, "P1": 1})
            self.assertEqual(
                [i["text_state"] for i in audit["findings"]], ["current", "legacy"]
            )
            self.assertTrue(
                session.matches(self.queue, {"guide.md"}, {"guide.md": [(2, 2)]})[0][
                    "direct"
                ]
            )
            (root / "guide.md").write_text("wrong\nsecond\n")
            self.assertEqual(
                session.backlog(root, self.queue)["findings"][0]["text_state"],
                "changed",
            )
            (root / "guide.md").write_text("first\nsecond\n")
            self.queue["revision"] = session.git(root, "rev-parse", "HEAD").strip()
            (root / "source.py").write_text("changed\ntwo\n")
            git("add", "source.py")
            cfg["handbook_sources"] = {}
            path.write_text(json.dumps(cfg))
            (root / "new.py").write_text("new")
            p = session.session(root, "HEAD", queue=self.queue, body=self.note)
            self.assertIn("new.py", p["changed"])
            self.assertEqual(p["summary"]["direct"], 1)
            self.assertEqual(p["owners"], {"source.py": ["guide.md"]})
            key = p["findings"][0]["id"]
            self.assertTrue(p["errors"])
            statement = (
                f"\nFinding {key}: fixed The new behavior is documented and tested."
            )
            self.assertTrue(session.evaluate(p, self.reason + statement))
            self.assertFalse(
                session.evaluate(
                    p, self.reason + statement.replace("fixed", "verified")
                )
            )
            self.assertTrue(session.evaluate(p, self.reason + statement * 2))
            self.assertNotIn("source.py", p["ledger_note"])
            self.queue["blobs"] = session.blobs(root, "HEAD", {"source.py"})
            (root / "source.py").write_text("inserted\none\ntwo\n")
            git("add", "source.py")
            git(
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.invalid",
                "-c",
                "commit.gpgsign=false",
                "commit",
                "-qm",
                "shift",
            )
            (root / "source.py").write_text("changed\none\ntwo\n")
            self.queue["revision"] = "c" * 40
            for _ in range(2):
                moved = session.session(
                    root, "HEAD", queue=self.queue, body=self.reason
                )
                self.assertEqual(moved["unverified_paths"], ["source.py"])
                self.assertEqual(moved["summary"]["direct"], 0)
                self.assertTrue(any("Guidance fallback" in e for e in moved["errors"]))
                self.queue.pop("blobs", None)

    def test_receipt_identity(self):
        repo = "owner/repo"
        stamp = dt.datetime.now(dt.timezone.utc).isoformat()
        run = dict(
            head_branch="main",
            head_sha="a" * 40,
            id=3,
            event="push",
            status="completed",
            conclusion="success",
            run_attempt=1,
            created_at=stamp,
            head_repository={"full_name": repo},
            path=".github/workflows/guidance-corrections.yml",
        )
        artifact = dict(
            expired=False,
            name="manual-v1-1-3-3-0-0-3-0-0-0-0-0-0-3-0-0-0-1",
            id=4,
            workflow_run=run.copy(),
            created_at=stamp,
            size_in_bytes=999,
        )
        target = io.BytesIO()
        with zipfile.ZipFile(target, "w") as archive:
            archive.writestr("review-queue.json", json.dumps(self.queue))

        def api(route):
            if route.startswith("artifacts?"):
                return {"artifacts": [artifact]}
            if route == "runs/3":
                return run
            self.assertEqual(route, "artifacts/4/zip")
            return target.getvalue()

        self.assertEqual(session.receipt(repo, api)[0], self.queue)
        for key, bad in [
            ("event", "pull_request"),
            ("head_sha", "c" * 40),
            ("run_attempt", 2),
            ("status", "queued"),
            ("conclusion", "failure"),
            ("head_repository", {"full_name": "another/repo"}),
            ("path", "other.yml"),
        ]:
            value = run[key]
            run[key] = bad
            with self.assertRaises(ValueError):
                session.receipt(repo, api)
            run[key] = value
        artifact["name"] = artifact["name"].replace("-3-3-", "-3-4-")
        with self.assertRaises(ValueError):
            session.receipt(repo, api)


if __name__ == "__main__":
    unittest.main()

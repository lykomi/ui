"""Use synthetic audit records and PR bodies to exercise actual guidance rules."""

import hashlib
import json
import shlex
import sys
from pathlib import Path
import subprocess
import tempfile
import unittest
import guidance_session


class GuidanceSessionBehavior(unittest.TestCase):
    def test_both_startup_reminders_ignore_prompt_and_checkout_imports(self):
        root = Path(__file__).resolve().parents[1]
        results = []
        with tempfile.TemporaryDirectory() as work:
            folder = Path(work)
            (folder / "json.py").write_text("raise RuntimeError('checkout import')\n")
            for path in (".codex/hooks.json", ".claude/settings.json"):
                entries = json.loads((root / path).read_text())["hooks"]["SessionStart"]
                (command,) = [
                    hook["command"]
                    for entry in entries
                    for hook in entry["hooks"]
                    if "LYKOMI session." in hook.get("command", "")
                ]
                python, *args = shlex.split(command)
                self.assertEqual(python, "python3")
                self.assertEqual(args[:3], ["-I", "-S", "-c"])
                for prompt in (
                    "short-canary",
                    "different and longer fictional prompt canary",
                ):
                    output = subprocess.run(
                        [sys.executable, *args],
                        cwd=folder,
                        check=True,
                        capture_output=True,
                        text=True,
                        timeout=5,
                        input=json.dumps({"prompt": prompt}),
                        env={"HOME": work, "PATH": "/usr/bin:/bin", "PYTHONPATH": work},
                    )
                    context = json.loads(output.stdout)["hookSpecificOutput"]
                    self.assertEqual(context["hookEventName"], "SessionStart")
                    self.assertIn("verify and finalize", context["additionalContext"])
                    self.assertNotIn(prompt, output.stdout + output.stderr)
                    results.append(context)
            self.assertEqual(results, [results[0]] * 4)
            self.assertEqual(sorted(p.name for p in folder.iterdir()), ["json.py"])

    def test_move_with_identical_words_marks_audit_coordinates_changed(self):
        paragraph = "The synthetic instruction is unchanged."
        receipt = {
            "schema": 1,
            "revision": "a" * 40,
            "groups": [
                {
                    "id": hashlib.sha256(paragraph.encode()).hexdigest(),
                    "occurrences": [
                        {
                            "priority": "P0",
                            "manual": "guide.md",
                            "line": 1,
                            "start": 0,
                            "length": len(paragraph),
                            "sources": [],
                            "evidence": "possible-contradiction",
                        }
                    ],
                }
            ],
        }
        with tempfile.TemporaryDirectory() as temporary_directory:
            root = Path(temporary_directory).resolve()
            manual = root / "guide.md"
            manual.write_text(paragraph + "\n")
            subprocess.run(["git", "init", "-q"], cwd=root, check=True)
            subprocess.run(["git", "add", manual.name], cwd=root, check=True)

            (original,) = guidance_session.backlog(root, receipt)["findings"]
            self.assertEqual(original["text_state"], "current")

            manual.write_text("\n" + paragraph + "\n")
            (moved,) = guidance_session.backlog(root, receipt)["findings"]
            self.assertEqual(moved["text_state"], "changed")
            self.assertEqual(moved["id"], original["id"])

    def test_direct_needs_matching_source_line(self):
        occurrence = dict(
            priority="P0",
            manual="guide.md",
            line=4,
            end_line=8,
            sources=[["source.py", 13]],
            evidence="possible-contradiction",
        )
        queue = dict(
            schema=1,
            revision="a" * 40,
            groups=[dict(id="b" * 64, occurrences=[occurrence])],
        )
        for line, expected in ((13, True), (14, False)):
            with self.subTest(line=line):
                (row,) = guidance_session.matches(
                    queue, {"source.py"}, {"source.py": [(line, line)]}
                )
                self.assertIs(row["direct"], expected)

    def test_direct_requires_evidence_and_fixed_requires_manual(self):
        plan = dict(
            owners={},
            changed=["source.py"],
            summary={"queue_loaded": True},
            findings=[dict(id="abc", direct=True, manual="guide.md")],
        )
        evidence = "Checked the current guard with a denied request."
        line = f"Finding abc: verified {evidence}"
        for body in ("", "Finding abc: verified brief", line + "\n" + line):
            with self.subTest(body=body):
                self.assertTrue(guidance_session.evaluate(plan, body))
        self.assertEqual(guidance_session.evaluate(plan, line), [])
        fixed = f"Finding abc: fixed {evidence}"
        self.assertIn(
            "Finding abc: fixed requires a manual change",
            guidance_session.evaluate(plan, fixed),
        )
        self.assertEqual(
            guidance_session.evaluate(
                dict(plan, changed=["source.py", "guide.md"]), fixed
            ),
            [],
        )

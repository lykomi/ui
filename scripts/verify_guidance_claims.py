"""Offline claim mutations and local publisher receipt checks."""

import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from guidance_claims import current, git, read, report


class Checks(unittest.TestCase):
    def setUp(self):
        self.config = current()

    def test_change_only_one_fact(self):
        _, path, _, field, prefix, suffix = self.config["prose"][0]
        body = read(path)
        start = body.index(prefix) + len(prefix)
        end = body.index(suffix, start)
        replacement = body[:start] + "999" + body[end:]
        data = report(self.config, lambda p: replacement if p == path else read(p))
        self.assertEqual(
            [f["field"] for f in data["facts"] if f["status"] == "fail"], [field]
        )
        self.assertTrue(all(s["review"] == "open" for s in data["sections"]))

    def test_uncovered_text_remains_open(self):
        path = "docs/README.md"
        data = report(
            self.config,
            lambda p: read(p) + ("\n\nExtra paragraph." * 300 if p == path else ""),
        )
        row = [s for s in data["sections"] if s["manual"] == path][-1]
        self.assertEqual((row["facts"], row["review"]), ([], "open"))

    def test_offline_context_and_missing_backlog(self):
        import re

        path = "docs/README.md"
        for phase in ("context", "backlog"):
            modified, n = re.subn(
                r"(?m)^(python3 scripts/guidance_session.py "
                + phase
                + r"[^\n]*?) --github [^\n]+$",
                r"\1",
                read(path),
            )
            self.assertEqual(n, 1)
            data = report(self.config, lambda p: modified if p == path else read(p))
            failed = [f["field"] for f in data["facts"] if f["status"] == "fail"]
            self.assertEqual(
                failed, [] if phase == "context" else ["arguments.backlog"]
            )

    def test_stable_after_unrelated_insertion(self):
        def ids(data):
            return [x["id"] for x in data["facts"]]

        self.assertEqual(
            ids(report(self.config)),
            ids(
                report(
                    self.config,
                    lambda p: "\n" + read(p) if p == "docs/README.md" else read(p),
                )
            ),
        )

    def test_literal_fields_without_running_workflows(self):
        def simulate(example, on):
            def get(path):
                if path == ".github/workflows/sample.yml":
                    return "on: " + on
                if path == "docs/README.md":
                    return read(path) + "\ngh workflow run sample.yml " + example + "\n"
                return read(path)

            return [
                x["field"]
                for x in report(self.config, get)["facts"]
                if x["status"] == "fail"
            ]

        for trigger in ("workflow_dispatch", "[workflow_dispatch]"):
            self.assertEqual(simulate("", trigger), [])
        on = "{workflow_dispatch: {inputs: {mode: {required: true, type: choice, options: [check]}}}}"
        self.assertEqual(simulate("-f mode=check", on), [])
        self.assertEqual(simulate("--field=mode=check", on), [])
        optional = on.replace("required: true", "default: check")
        for example in ("--field=mode=apply", "-Fmode=wrong", "-f"):
            self.assertEqual(simulate(example, optional), ["literal-fields"])
        for args in (
            "",
            "-f mode=apply",
            "-F other=@missing",
            "-f mode=check -f mode=check",
        ):
            self.assertEqual(simulate(args, on), ["literal-fields"])

    def test_behavior_count_requires_the_same_run_attempt(self):
        revision = git("rev-parse", "HEAD").decode().strip()
        checker = Path(__file__).with_name("guidance_claims.py")
        for receipt, prefix, tail, expected_cases in (
            ("2-3", "claims-v2-", "-0-3-2", 3),
            ("1-3", "claims-v1-", "-0-2", None),
            ("2-0", "claims-v1-", "-0-2", None),
            ("", "claims-v1-", "-0-2", None),
        ):
            with self.subTest(receipt=receipt), tempfile.TemporaryDirectory() as work:
                output = Path(work) / "output"
                subprocess.run(
                    [sys.executable, "-IB", str(checker), "--publish"],
                    env={
                        **os.environ,
                        "GITHUB_SHA": revision,
                        "GITHUB_RUN_ATTEMPT": "2",
                        "CASE_RECEIPT": receipt,
                        "RUNNER_TEMP": work,
                        "GITHUB_OUTPUT": str(output),
                        "GITHUB_STEP_SUMMARY": str(Path(work) / "summary"),
                    },
                    check=True,
                    capture_output=True,
                    timeout=30,
                )
                marker = output.read_text().strip().removeprefix("marker=")
                self.assertTrue(marker.startswith(prefix), marker)
                self.assertTrue(marker.endswith(tail), marker)
                report = json.loads((Path(work) / "claims.json").read_text())
                self.assertEqual(report["revision"], revision)
                self.assertEqual(report["attempt"], 2)
                if expected_cases is None:
                    self.assertNotIn("behavior_cases", report)
                else:
                    self.assertEqual(report["behavior_cases"], expected_cases)

    def test_missing_examples(self):
        with self.assertRaisesRegex(ValueError, "Missing session"):
            report(
                self.config,
                lambda p: read(p).replace(
                    "python3 scripts/guidance_session.py ", "removed "
                )
                if p == "docs/README.md"
                else read(p),
            )


if __name__ == "__main__":
    unittest.main()

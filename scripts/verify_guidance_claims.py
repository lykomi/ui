"""Mutation tests for the claim checker, using only in-memory inputs."""

from guidance_claims import current, read, report
import unittest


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

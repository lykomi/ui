"""Mutation checks for missing evidence and invalid test selections."""

import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import json

spec = importlib.util.spec_from_file_location(
    "outcomes", Path(__file__).with_name("guidance_outcomes.py")
)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class BindingTests(unittest.TestCase):
    def test_exact_unambiguous_sentence(self):
        self.assertEqual(
            module.locate("Heading\n\nOnly a\npreview.", "Only a preview."), 3
        )
        for text in (
            "Only a write.",
            "Only a preview. Only a preview.",
            "NotOnly a preview.",
            "Only a preview.extra",
        ):
            with self.assertRaises(ValueError):
                module.locate(text, "Only a preview.")

    def test_no_pass_on_empty_failed_skipped_or_wrong_case_count(self):
        class Fixture(unittest.TestCase):
            def test_run(self):
                pass

        with tempfile.TemporaryDirectory() as work:
            root = Path(work).resolve()
            (root / "scripts").mkdir()
            (root / "guide.md").write_text("Preview.")
            case = dict(
                manual="guide.md",
                excerpt="Preview.",
                test="test_fixture.Fixture.test_run",
            )
            (root / "scripts/guidance_outcomes.json").write_text(json.dumps([case]))
            for count, flags in [
                (0, {}),
                (2, {}),
                (1, {"skipped": ["skip"]}),
                (1, {"expectedFailures": ["xfail"]}),
                (1, {"failures": ["failure"]}),
            ]:
                outcome = unittest.TestResult()
                outcome.testsRun = count
                for field, value in flags.items():
                    setattr(outcome, field, value)
                with (
                    patch.object(module, "ROOT", root),
                    patch.object(module.sys, "path", list(module.sys.path)),
                    patch.object(
                        unittest.defaultTestLoader,
                        "loadTestsFromName",
                        return_value=unittest.TestSuite([Fixture("test_run")]),
                    ),
                    patch.object(unittest.TextTestRunner, "run", return_value=outcome),
                    self.assertRaisesRegex(ValueError, "failed"),
                ):
                    module.exercise()


if __name__ == "__main__":
    unittest.main()

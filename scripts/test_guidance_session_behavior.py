"""Use synthetic audit records and PR bodies to exercise actual guidance rules."""

import unittest
import guidance_session


class GuidanceSessionBehavior(unittest.TestCase):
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

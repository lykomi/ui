"""Run named offline behavior cases and bind them to exact handbook excerpts."""

import argparse
import contextlib
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]


def fingerprint(value):
    return hashlib.sha256(value.encode()).hexdigest()


def locate(body, excerpt):
    # Ignore line wrapping but require one complete, unambiguous sequence.
    words = list(re.finditer(r"\S+", body))
    normalized = " ".join(m[0] for m in words)
    if not excerpt or normalized.count(excerpt) != 1:
        raise ValueError("Missing or ambiguous handbook statement")
    before = normalized[: normalized.index(excerpt)]
    if (before and not before.endswith(" ")) or normalized[
        len(before) + len(excerpt) :
    ][:1] not in ("", " "):
        raise ValueError("Partial statement start")
    pos = words[before.count(" ")].start()
    return body.count("\n", 0, pos) + 1


def exercise():
    sys.path[:0] = [str(ROOT / p) for p in ("scripts", "tests", "scripts/agent_lab")]
    cases = json.loads((ROOT / "scripts/guidance_outcomes.json").read_text())
    seen = set()
    results = []
    for case in cases:
        manual, excerpt, name = (case[k] for k in ("manual", "excerpt", "test"))
        if (
            not re.fullmatch(r"(?:[\w-]+/)*[\w-]+\.md", manual)
            or (ROOT / manual).resolve() != ROOT / manual
        ):
            raise ValueError("Invalid manual")
        if not re.fullmatch(r"test_\w+\.\w+\.test_\w+", name) or name in seen:
            raise ValueError("Invalid or duplicate test")
        seen.add(name)
        line = locate((ROOT / manual).read_text(), excerpt)
        suite = unittest.defaultTestLoader.loadTestsFromName(name)
        result = unittest.TextTestRunner(stream=io.StringIO()).run(suite)
        if (
            result.testsRun != 1
            or result.skipped
            or result.expectedFailures
            or not result.wasSuccessful()
        ):
            raise ValueError(f"{manual}:{line} failed {name}")
        results.append(
            dict(
                manual=manual,
                line=line,
                statement=fingerprint(excerpt),
                test=name,
                result="pass",
            )
        )
    if not results:
        raise ValueError("Empty behavior registry")
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--publish", action="store_true")
    parser.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.worker:
        with (
            contextlib.redirect_stdout(io.StringIO()),
            contextlib.redirect_stderr(io.StringIO()),
        ):
            outcomes = exercise()
        print(json.dumps(outcomes))
        return
    revision = subprocess.check_output(
        ["git", "rev-parse", "HEAD"], cwd=ROOT, text=True
    ).strip()
    with tempfile.TemporaryDirectory() as work:
        # Test fixture output may include synthetic service data or workflow commands.
        run = subprocess.run(
            [sys.executable, "-IB", __file__, "--worker"],
            cwd=ROOT,
            env={"HOME": work, "TMPDIR": work, "PATH": "/usr/bin:/bin"},
            capture_output=True,
            timeout=90,
        )
        if run.returncode:
            error = run.stderr.decode(errors="replace").splitlines()
            raise SystemExit(
                "Behavior suite failed: "
                + (error[-1][:220] if error else "worker exited")
            )
        results = json.loads(run.stdout)
    for item in results:
        print(f"{item['manual']}:{item['line']} passed {item['test']}")
    if args.publish:
        if revision != os.environ["GITHUB_SHA"]:
            raise ValueError("Unexpected revision")
        attempt = int(os.environ["GITHUB_RUN_ATTEMPT"])
        output = Path(os.environ["RUNNER_TEMP"]) / "outcomes.json"
        output.write_text(
            json.dumps(
                dict(schema=1, revision=revision, attempt=attempt, results=results),
                indent=2,
            )
            + "\n"
        )
        with open(os.environ["GITHUB_OUTPUT"], "a") as out:
            print(f"cases={attempt}-{len(results)}", file=out)
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as out:
            print(
                f"### Handbook behavior\n\n{len(results)} offline cases passed. Inspect outcomes.json for each tested scope. Other claims remain open.",
                file=out,
            )


if __name__ == "__main__":
    main()

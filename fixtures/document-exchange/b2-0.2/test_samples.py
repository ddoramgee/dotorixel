"""Regression check for the required checked-in sample set."""

import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent


class SampleVerificationTest(unittest.TestCase):
    def test_rejects_missing_required_sample(self):
        with tempfile.TemporaryDirectory() as directory:
            samples = Path(directory) / "samples"
            shutil.copytree(ROOT / "samples", samples)
            (samples / "unknown-version.b2").unlink()
            result = subprocess.run(
                [sys.executable, "-B", str(ROOT / "verify.py"), str(samples), "--samples"],
                capture_output=True, text=True,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("Missing ['unknown-version.b2']", result.stderr)


if __name__ == "__main__":
    unittest.main()

"""A packaged JSON analysis asset is valid interoperable JSON."""

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile


SCRIPT = (Path(__file__).resolve().parents[1] / ".agents" / "skills" /
          "minimax-studio-creative" / "scripts" / "package_project.py")


class CreativeJsonAnalysisTest(unittest.TestCase):
    def test_rejects_nonstandard_analytics_and_allows_healthy_same_path_retry(self):
        for token in ("NaN", "Infinity", "-Infinity"):
            with self.subTest(token=token), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                output = root / "delivery.zip"
                report = root / "report.json"
                manifest = {
                    "version": 1, "title": "Analysis",
                    "items": [{"id": "report", "kind": "analysis", "status": "approved",
                               "path": report.name}],
                }
                (root / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
                report.write_text('{"nested": [{"score": ' + token + '}]}', encoding="utf-8")
                args = [sys.executable, str(SCRIPT), str(root), str(output)]
                broken = subprocess.run(args, capture_output=True, text=True)
                self.assertNotEqual(broken.returncode, 0)
                self.assertIn("file contents do not match .json", broken.stderr)
                self.assertFalse(output.exists())

                valid = b'\xef\xbb\xbf{ "nested": [{"score": null, "warning": "NaN", "ok": 0, "exp": 1e309}]}\r\n'
                report.write_bytes(valid)
                good = subprocess.run(args, capture_output=True, text=True)
                self.assertEqual(good.returncode, 0, good.stderr)
                with ZipFile(output) as archive:
                    self.assertEqual(archive.read(report.name), valid)

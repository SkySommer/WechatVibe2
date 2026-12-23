import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import windows_ci as ci


class WindowsBuildTests(unittest.TestCase):
    def test_version_only_changes_distribution_name(self):
        internal, default = ci.versions("")
        self.assertEqual(internal, default)
        self.assertEqual(ci.versions("9.2.1"), (internal, "9.2.1"))
        for bad in ("1.0", "v1.0.0", "../1.0.0", "01.1.1", "1.0.0\n", "1.0.0; echo"):
            with self.assertRaises(ValueError):
                ci.versions(bad)

    def test_only_one_fresh_verified_directory_allowed(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(ci, "BUILDS", Path(tmp)):
            old = Path(tmp) / "build-old"
            old.mkdir()
            with self.assertRaises(RuntimeError):
                ci.current_build({old})
            new = Path(tmp) / "build-new"
            new.mkdir()
            output = new / "release/win-unpacked"
            report = new / "build-verification.json"
            data = dict(version=ci.versions("")[0], verifiedFiles=1,
                        buildDirectory=str(new), preview=str(output))
            report.write_text(json.dumps(data))
            self.assertEqual(ci.current_build({old}), (output, report))
            with self.assertRaises(RuntimeError):
                ci.current_build(set())
            report.write_text(json.dumps({**data, "preview": str(old)}))
            with self.assertRaises(RuntimeError):
                ci.current_build({old})


if __name__ == "__main__":
    unittest.main()

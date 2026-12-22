#!/usr/bin/env python3
"""Focused tests for web.resolve_upload_path (D2 hardcoded-root fix)."""
import os, pathlib, sys, tempfile, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import web

class UploadRoot(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        base = os.path.realpath(self.tmp.name)
        self.root = os.path.join(base, "uploads"); os.makedirs(self.root)
        self.sibling = os.path.join(base, "uploads-evil"); os.makedirs(self.sibling)
        self.inside = os.path.join(self.root, "ok.txt")
        pathlib.Path(self.inside).write_text("hi")
        self.outside = os.path.join(self.sibling, "secret.txt")
        pathlib.Path(self.outside).write_text("no")
        self.env = {"LINH_WEB_UPLOAD_ROOT": self.root}
    def tearDown(self): self.tmp.cleanup()

    def test_configured_root_allows_inside(self):
        self.assertEqual(web.resolve_upload_path(self.inside, self.env), self.inside)
    def test_traversal_blocked(self):
        sneaky = os.path.join(self.root, "..", "uploads-evil", "secret.txt")
        with self.assertRaises(SystemExit): web.resolve_upload_path(sneaky, self.env)
    def test_sibling_prefix_blocked(self):
        with self.assertRaises(SystemExit): web.resolve_upload_path(self.outside, self.env)
    def test_symlink_escape_blocked(self):
        link = os.path.join(self.root, "link.txt")
        try: os.symlink(self.outside, link)
        except (OSError, NotImplementedError): self.skipTest("symlinks unavailable")
        with self.assertRaises(SystemExit): web.resolve_upload_path(link, self.env)
    def test_env_override_widens_root(self):
        env = {"LINH_WEB_UPLOAD_ROOT": os.path.dirname(self.root)}
        self.assertEqual(web.resolve_upload_path(self.outside, env), self.outside)
    def test_default_root_is_cwd(self):
        old = os.getcwd()
        try:
            os.chdir(self.root)
            self.assertEqual(web.resolve_upload_path("ok.txt", {}), self.inside)
            with self.assertRaises(SystemExit):
                web.resolve_upload_path(self.outside, {})
        finally: os.chdir(old)

if __name__ == "__main__":
    unittest.main(verbosity=2)

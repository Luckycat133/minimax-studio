from pathlib import Path
import tempfile
import unittest
from html.parser import HTMLParser
from hashlib import sha256
from base64 import b64encode
from scripts.build_offline import build_offline, inline_esm_modules, strip_static_imports

class InlineContent(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.tag = None
        self.script = ''
        self.style = ''
        self.policy = ''
        self.remote_assets = []
    def handle_starttag(self, tag, attrs):
        data = dict(attrs)
        if tag in ('script', 'style'):
            self.tag = tag
        if tag == 'meta' and data.get('http-equiv') == 'Content-Security-Policy':
            self.policy = data['content']
        if tag == 'script' and data.get('src'):
            self.remote_assets.append(data['src'])
        if tag == 'link' and data.get('rel') == 'stylesheet':
            self.remote_assets.append(data['href'])
    def handle_endtag(self, tag):
        if self.tag == tag:
            self.tag = None

    def handle_data(self, data):
        if self.tag == 'script':
            self.script += data
        if self.tag == 'style':
            self.style += data


class OfflineBuildTests(unittest.TestCase):
    def test_bundle_is_self_contained_and_has_exact_csp_hashes(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / 'offline.html'
            build_offline(target)
            html = target.read_text()
            parser = InlineContent()
            parser.feed(html)
            self.assertFalse(parser.remote_assets)
            for text in (parser.script, parser.style):
                self.assertTrue(text)
                digest = b64encode(sha256(text.encode()).digest()).decode()
                self.assertIn(f"'sha256-{digest}'", parser.policy)
            self.assertIn("connect-src 'none'", parser.policy)
            self.assertIn("media-src 'self' blob:", parser.policy)
            self.assertNotIn('href="index.html"', html)
            self.assertNotIn("from './dialogue-core.mjs'", parser.script)
            self.assertNotIn('\nexport ', parser.script)
            with self.assertRaises(FileExistsError):
                build_offline(target)

    def test_multiline_static_imports_and_residual_syntax_fail_closed(self):
        sample = "import {\n  alpha,\n  beta\n} from './dep.mjs';\nexport const value = 42;\n"
        self.assertEqual(strip_static_imports(sample), "export const value = 42;\n")
        bundled = inline_esm_modules([sample], "import {\n  value\n} from './mod.mjs';\nconsole.log(value);\n")
        self.assertIn("const {value} =", bundled)
        self.assertNotIn("import ", bundled)
        with self.assertRaises(ValueError):
            inline_esm_modules(["export default function unsupported() {}\n"], "console.log(1);\n")

    def test_dangling_output_link_does_not_create_its_target(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "unrelated.html"
            output = Path(directory) / "offline.html"
            output.symlink_to(target)
            with self.assertRaises(FileExistsError):
                build_offline(output)
            self.assertTrue(output.is_symlink())
            self.assertFalse(target.exists())

    def test_missing_anchors_fail_closed(self):
        root = Path(__file__).resolve().parent.parent
        dialogue_html = (root / "dialogue.html").read_text(encoding="utf-8")
        for missing_snippet in (
            "connect-src 'self'",
            '  <script type="module" src="js/dialogue.mjs"></script>',
        ):
            with self.subTest(missing_snippet=missing_snippet):
                with tempfile.TemporaryDirectory() as directory:
                    fixture_root = Path(directory) / "repo"
                    for rel in (
                        "dialogue.html",
                        "css/styles.css",
                        "css/components.css",
                        "css/dialogue.css",
                        "js/dialogue.mjs",
                        "js/dialogue-core.mjs",
                        "js/production-core.mjs",
                        "js/production-storage.mjs",
                        "js/production-queue.mjs",
                        "js/dialogue-state.mjs",
                        "js/dialogue-queue-ui.mjs",
                    ):
                        src = root / rel
                        dst = fixture_root / rel
                        dst.parent.mkdir(parents=True, exist_ok=True)
                        content = src.read_text(encoding="utf-8")
                        if rel == "dialogue.html":
                            content = content.replace(missing_snippet, "", 1)
                        dst.write_text(content, encoding="utf-8")
                    with self.assertRaises(ValueError):
                        build_offline(Path(directory) / "out.html", root=fixture_root)
                    self.assertNotEqual(dialogue_html, "")

    def test_existing_regular_file_fails_closed(self):
        with tempfile.TemporaryDirectory() as directory:
            target = Path(directory) / "offline.html"
            target.write_text("existing", encoding="utf-8")
            with self.assertRaises(FileExistsError):
                build_offline(target)


if __name__ == '__main__':
    unittest.main()

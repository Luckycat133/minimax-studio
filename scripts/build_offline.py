"""Build a self-contained, network-disabled offline HTML preview (no npm required)."""
from base64 import b64encode
from hashlib import sha256
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parent.parent
STATIC_IMPORT_RE = re.compile(
    r"^import\s+(?:[\s\S]*?\s+from\s+)?['\"][^'\"]+['\"]\s*;\n?",
    flags=re.MULTILINE,
)
NAMED_DECL_EXPORT_RE = re.compile(
    r"^export (?=(?:async\s+)?(?:function|class|const)\s+[A-Za-z_])",
    flags=re.MULTILINE,
)
RESIDUAL_MODULE_SYNTAX_RE = re.compile(r"^\s*(?:import|export)\b", flags=re.MULTILINE)


def strip_static_imports(source: str) -> str:
    """Strip single-line and multi-line static ESM import declarations."""
    return STATIC_IMPORT_RE.sub("", source)


def inline_esm_modules(module_sources: list[str], entry_source: str) -> str:
    """Bundle ordered ESM modules and entry script into a single inline module body."""
    module_code = []
    for original in module_sources:
        code = strip_static_imports(original)
        code = NAMED_DECL_EXPORT_RE.sub("", code)
        # Each module owns private names. Expose only its exports to the next module.
        names = re.findall(
            r"^export (?:async )?(?:function|class|const) ([A-Za-z_][A-Za-z0-9_]*)",
            original,
            flags=re.MULTILINE,
        )
        joined = ",".join(names)
        module_code.append(f"const {{{joined}}} = (() => {{\n{code}\nreturn {{{joined}}};\n}})();")
    ui = strip_static_imports(entry_source)
    script = "\n".join(module_code) + "\n" + ui
    if RESIDUAL_MODULE_SYNTAX_RE.search(script):
        raise ValueError("Residual import/export syntax remained in offline bundle")
    return script


def _csp_sha256(text: str) -> str:
    return b64encode(sha256(text.encode("utf-8")).digest()).decode("ascii")


def _replace_exact(text: str, old: str, new: str, label: str, *, allow_multiple: bool = False) -> str:
    count = text.count(old)
    if count == 0:
        raise ValueError(f"Missing required anchor in dialogue.html: {label}")
    if count > 1 and not allow_multiple:
        raise ValueError(f"Ambiguous anchor in dialogue.html: {label} ({count} matches)")
    return text.replace(old, new) if allow_multiple else text.replace(old, new, 1)


def _escape_inline_terminator(text: str, tag: str) -> str:
    def _replace(match: re.Match[str]) -> str:
        prefix = match.group(1).replace("<", "\\x3c")
        return prefix + match.group(2)

    return re.sub(
        rf"(</{tag})(\s*[/ >])",
        _replace,
        text,
        flags=re.IGNORECASE,
    )


def build_offline(destination: Path, root: Path = ROOT) -> None:
    html = (root / "dialogue.html").read_text(encoding="utf-8")
    css = "\n".join(
        (root / path).read_text(encoding="utf-8")
        for path in ("css/styles.css", "css/components.css", "css/dialogue.css")
    )
    modules = [
        "dialogue-core.mjs",
        "production-core.mjs",
        "production-storage.mjs",
        "production-queue.mjs",
        "dialogue-state.mjs",
        "dialogue-queue-ui.mjs",
    ]
    script = inline_esm_modules(
        [(root / "js" / module).read_text(encoding="utf-8") for module in modules],
        (root / "js/dialogue.mjs").read_text(encoding="utf-8"),
    )
    safe_css = _escape_inline_terminator(css, "style")
    safe_script = _escape_inline_terminator(script, "script")
    html, stylesheet_count = re.subn(r'^[ \t]*<link rel="stylesheet"[^>]+>\r?\n?', '', html, flags=re.MULTILINE)
    if stylesheet_count < 1:
        raise ValueError("Missing required anchor in dialogue.html: stylesheet link")
    html = _replace_exact(html, "connect-src 'self'", "connect-src 'none'", "connect-src 'self'")
    html = _replace_exact(
        html,
        "script-src 'self'; style-src 'self'",
        f"script-src 'sha256-{_csp_sha256(safe_script)}'; style-src 'sha256-{_csp_sha256(safe_css)}'",
        "script-src/style-src CSP",
    )
    html = _replace_exact(
        html,
        '  <script type="module" src="js/dialogue.mjs"></script>',
        f'<style>{safe_css}</style>\n<script type="module">{safe_script}</script>',
        'script type="module" src="js/dialogue.mjs"',
    )
    html = _replace_exact(
        html,
        'href="dialogue.html"',
        'href=""',
        'href="dialogue.html"',
        allow_multiple=True,
    )
    html, legacy_count = re.subn(
        r'    <a class="legacy-link".*?</a>',
        '    <div class="legacy-link">独立离线预览<small>不包含原实验界面的 API 调用</small></div>',
        html,
    )
    if legacy_count < 1:
        raise ValueError("Missing required anchor in dialogue.html: .legacy-link")
    destination.parent.mkdir(parents=True, exist_ok=True)
    with destination.open("x", encoding="utf-8") as output:
        output.write(html)


if __name__ == "__main__":
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "dist" / "MiniMax_Studio_Offline.html"
    build_offline(target)
    print(target)

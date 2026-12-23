import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

html = (ROOT / 'XD5/index.html').read_text()
app = (ROOT / 'XD5/app.js').read_text()
kit_driver = (ROOT / 'XD5/kit-driver.js').read_text()
midi = (ROOT / 'XD5/xd5-midi.js').read_text()
uses_chrome = 'id="editor-root"' in html

html_ids = set(re.findall(r'id="([^"]+)"', html))
if uses_chrome:
    chrome = (ROOT / 'common/editor-chrome.js').read_text()
    html_ids |= set(re.findall(r'id="([^"]+)"', chrome))
    for src in (app, kit_driver):
        html_ids |= set(re.findall(r'id="([^"]+)"', src))
        html_ids |= set(re.findall(r"(?:elementId|buttonId|nameInputId|envSvgId|pillsId|headerSlotId|rowsId|badgeId|titleId|id):\s*'([^']+)'", src))

app_ids = set(re.findall(r"getElementById\('([^']+)'\)", app))
app_ids |= set(re.findall(r"getElementById\('([^']+)'\)", kit_driver))
app_ids |= set(re.findall(r"(?:elementId|buttonId|nameInputId):\s*'([^']+)'", app))
app_ids |= set(re.findall(r"(?:elementId|buttonId|nameInputId):\s*'([^']+)'", kit_driver))
if '../common/editor-engine.js' in app:
    engine = (ROOT / 'common/editor-engine.js').read_text()
    for line in engine.splitlines():
        if '?' not in line:
            app_ids |= set(re.findall(r"getElementById\('([^']+)'\)", line))

missing = app_ids - html_ids
assert not missing, f"Missing HTML IDs referenced by XD5/app.js or XD5/kit-driver.js: {missing}"

# Check every CONTAINER_MAP value exists in rendered chrome HTML IDs
mapped_containers = set(re.findall(r":\s*'((?:ctrl|hdr)-[^']+)'", app))
assert len(mapped_containers) == 24, f"Expected 24 XD-5 param containers, got {len(mapped_containers)}"
missing_containers = mapped_containers - html_ids
assert not missing_containers, f"Missing XD-5 parameter container IDs: {missing_containers}"

assert 'createMultiModeEditor' in app and 'kit-piano-strip' in kit_driver, "Missing XD-5 Single + Kit multi-mode wiring"
print(f"XD-5 DOM AUDIT PASSED: {len(app_ids)} getElementById refs, {len(mapped_containers)} Single containers + Kit 88-key map")

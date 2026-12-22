import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

html = (ROOT / 'Pro800/index.html').read_text()
app = (ROOT / 'Pro800/app.js').read_text()
midi = (ROOT / 'Pro800/pro800-midi.js').read_text()
uses_chrome = 'id="editor-root"' in html

html_ids = set(re.findall(r'id="([^"]+)"', html))
if uses_chrome:
    chrome = (ROOT / 'common/editor-chrome.js').read_text()
    html_ids |= set(re.findall(r'id="([^"]+)"', chrome))
    html_ids |= set(re.findall(r"(?:elementId|buttonId|nameInputId|envSvgId|pillsId|rowsId|badgeId|id):\s*'([^']+)'", app))
app_ids = set(re.findall(r"getElementById\('([^']+)'\)", app))
app_ids |= set(re.findall(r"(?:elementId|buttonId|nameInputId):\s*'([^']+)'", app))
if '../common/editor-engine.js' in app:
    engine = (ROOT / 'common/editor-engine.js').read_text()
    for line in engine.splitlines():
        if '?' not in line:
            app_ids |= set(re.findall(r"getElementById\('([^']+)'\)", line))
missing = app_ids - html_ids
assert not missing, f"Missing HTML IDs referenced by app.js: {missing}"

containers = (
    set(re.findall(r"section:\s*'([^']+)',\s*group:\s*'([^']+)'", app))
    if uses_chrome
    else set(re.findall(r'data-section="([^"]+)"\s+data-group="([^"]+)"', html))
)
param_groups = set(re.findall(r"section:\s*'([^']+)',\s*group:\s*'([^']+)'", midi))
missing_containers = param_groups - containers
assert not missing_containers, f"Missing parameter containers in HTML: {missing_containers}"

print(f"PRO-800 DOM AUDIT PASSED: {len(app_ids)} getElementById refs, {len(containers)} param containers")

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

html = (ROOT / 'K4r/index.html').read_text()
app = (ROOT / 'K4r/app.js').read_text()
midi = (ROOT / 'K4r/k4r-midi.js').read_text()
uses_chrome = 'id="editor-root"' in html

html_ids = set(re.findall(r'id="([^"]+)"', html))
if uses_chrome:
    chrome = (ROOT / 'common/editor-chrome.js').read_text()
    html_ids |= set(re.findall(r'id="([^"]+)"', chrome))
    html_ids |= set(re.findall(r"(?:elementId|buttonId|nameInputId|envSvgId|pillsId|headerSlotId|rowsId|badgeId|id):\s*'([^']+)'", app))
app_ids = set(re.findall(r"getElementById\('([^']+)'\)", app))
app_ids |= set(re.findall(r"(?:elementId|buttonId|nameInputId):\s*'([^']+)'", app))
if '../common/editor-engine.js' in app:
    engine = (ROOT / 'common/editor-engine.js').read_text()
    for line in engine.splitlines():
        if '?' not in line:
            app_ids |= set(re.findall(r"getElementById\('([^']+)'\)", line))
missing = app_ids - html_ids
assert not missing, f"Missing HTML IDs referenced by app.js: {missing}"

# Check static container names plus buildSourceParams / buildFilterParams template containers
param_containers = set(re.findall(r"container:\s*'([^']+)'", midi))
param_containers |= {
    'ctrl-s1', 'ctrl-s2', 'ctrl-dca1', 'ctrl-dca2',
    'hdr-s1-mute', 'hdr-s2-mute', 'hdr-s3-mute', 'hdr-s4-mute',
    'ctrl-dd-s3', 'ctrl-dd-s4', 'ctrl-dd-dca3', 'ctrl-dd-dca4',
    'ctrl-dd-s1-extra', 'ctrl-dd-s2-extra', 'ctrl-dd-s3-extra', 'ctrl-dd-s4-extra',
    'ctrl-dcf1', 'ctrl-dcf1-env', 'ctrl-dd-dcf1-extra',
    'ctrl-dd-dcf2', 'ctrl-dd-dcf2-env',
}
missing_containers = param_containers - html_ids
assert not missing_containers, f"Missing parameter container IDs in HTML: {missing_containers}"

print(f"K4R DOM AUDIT PASSED: {len(app_ids)} getElementById refs, {len(param_containers)} param containers")

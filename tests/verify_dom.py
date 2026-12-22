import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def extract_html_ids(html_text):
    return set(re.findall(r'\bid="([^"]+)"', html_text))


def extract_js_get_element_by_id(js_text):
    return set(re.findall(r"getElementById\(\s*['\"]([^'\"]+)['\"]\s*\)", js_text))


def extract_driver_declared_ids(js_text):
    return set(
        re.findall(
            r"(?:elementId|buttonId|nameInputId|envSvgId|pillsId|rowsId|badgeId|id):\s*['\"]([^'\"]+)['\"]",
            js_text,
        )
    )


def extract_engine_required_ids(engine_text):
    ids = set()
    for line in engine_text.splitlines():
        if '?' in line:
            continue
        for m in re.finditer(r"getElementById\(\s*['\"]([^'\"]+)['\"]\s*\)", line):
            ids.add(m.group(1))
    return ids


def extract_html_section_groups(html_text):
    return set(re.findall(r'data-section="([^"]+)"\s+data-group="([^"]+)"', html_text))


def extract_js_section_groups(js_text):
    return set(re.findall(r"section:\s*'([^']+)'[^}]*?group:\s*'([^']+)'", js_text))


def audit_app(name, html_rel, app_rel, midi_rel):
    html = (ROOT / html_rel).read_text()
    js = (ROOT / app_rel).read_text()
    midi = (ROOT / midi_rel).read_text()
    uses_engine = '../common/editor-engine.js' in js
    uses_chrome = 'id="editor-root"' in html

    html_ids = extract_html_ids(html)
    chrome_js = (ROOT / 'common/editor-chrome.js').read_text() if uses_chrome else ''
    if uses_chrome:
        html_ids |= extract_html_ids(chrome_js) | extract_driver_declared_ids(js)

    js_ids = extract_js_get_element_by_id(js) | set(
        re.findall(r"(?:elementId|buttonId|nameInputId):\s*['\"]([^'\"]+)['\"]", js)
    )
    if uses_engine:
        engine_js = (ROOT / 'common/editor-engine.js').read_text()
        js_ids |= extract_engine_required_ids(engine_js)
        assert './dialogs.js' in engine_js, f'{name}: common/editor-engine.js missing ./dialogs.js import'
    else:
        assert '../common/dialogs.js' in js, f'{name}: Missing ../common/dialogs.js import'

    missing_ids = sorted(i for i in js_ids if i not in html_ids)
    assert not missing_ids, f'{name}: Missing HTML IDs referenced in {app_rel}: {missing_ids}'

    # Check unsaved-dialog roles & actions expected by common/dialogs.js
    dlg_source = chrome_js if uses_chrome else html
    m = re.search(r'<dialog[^>]*id="unsaved-dialog"[\s\S]*?</dialog>', dlg_source)
    assert m, f'{name}: Missing #unsaved-dialog'
    dlg = m.group(0)
    assert 'data-role="unsaved-msg"' in dlg, f'{name}: Missing data-role="unsaved-msg" in #unsaved-dialog'
    for act in ('store-origin', 'store-as', 'discard', 'cancel'):
        assert f'data-action="{act}"' in dlg, f'{name}: Missing data-action="{act}" in #unsaved-dialog'

    # Check section/group containers
    html_groups = extract_js_section_groups(js) if uses_chrome else extract_html_section_groups(html)
    midi_groups = extract_js_section_groups(midi)
    if name == 'MAX' and ('oscillator', 'waves') in midi_groups:
        assert ('oscillator', 'waves-toggles') in html_groups and ('oscillator', 'waves-sliders') in html_groups
        midi_groups.remove(('oscillator', 'waves'))
    missing_groups = sorted(g for g in midi_groups if g not in html_groups)
    assert not missing_groups, f'{name}: Missing (section, group) containers in {html_rel}: {missing_groups}'

    assert 'chk-live-send' not in html and 'chk-live-send' not in js, f'{name}: Stale chk-live-send found!'

    print(f'OK: {name} DOM audit passed ({len(js_ids)} getElementById refs, {len(midi_groups)} containers).')


audit_app('MAX', 'Max/index.html', 'Max/app.js', 'Max/max-midi.js')
audit_app('Matrix-1000', 'Matrix1000/index.html', 'Matrix1000/app.js', 'Matrix1000/matrix1000-midi.js')

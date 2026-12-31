"""The support baseline's lines for a test environment listed as entries.

Project details keeps the browsers, assistive technology, automated tools
and mobile devices an audit was tested with at projectDetails.environment:

    {"browsers": [{"id", "name", "version"}],
     "at":       [{"id", "name", "version", "browsers": [browser ids]}],
     "tools":    [{"id", "name", "version", "browsers": [browser ids]}],
     "devices":  [{"id", "name", "kind": "native" | "emulated",
                   "browser", "mobileBrowser"}],
     "notes":    [{"id", "source": "ios" | "android", "text"}]}

The browser's report reads that record through workbench-environment.js
(normalise, reportLines) and report-document.js (environmentLines,
baselineLines). This reference prints the same lines from the same record,
so each rule here follows its JavaScript counterpart: a change to one is a
change to both.
"""
import re

GROUPS = ('browsers', 'at', 'tools', 'devices')
NOTE_SOURCES = ('ios', 'android')


def _clean(value):
    return re.sub(r'\s+', ' ', value).strip() if isinstance(value, str) else ''


def _list(value):
    return value if isinstance(value, list) else []


def _unique_links(ids, browser_ids):
    links = []
    for value in ids:
        link = _clean(value)
        if link in browser_ids and link not in links:
            links.append(link)
    return links


def normalise(value):
    """A well-formed record from whatever is stored: unnamed entries and
    repeated ids are dropped, and browser links point only at listed
    browsers. An id belongs to the first group that claims it, in the order
    browsers, devices, notes, assistive technology, tools."""
    source = value if isinstance(value, dict) else {}
    seen = set()

    def keep(entry):
        if not isinstance(entry, dict) or not _clean(entry.get('id')) or _clean(entry.get('id')) in seen:
            return False
        seen.add(_clean(entry.get('id')))
        return True

    browsers = [
        {'id': _clean(entry.get('id')), 'name': _clean(entry.get('name')), 'version': _clean(entry.get('version'))}
        for entry in _list(source.get('browsers')) if keep(entry) and _clean(entry.get('name'))
    ]
    browser_ids = {entry['id'] for entry in browsers}

    devices = []
    for entry in _list(source.get('devices')):
        if not (keep(entry) and _clean(entry.get('name'))):
            continue
        kind = 'emulated' if entry.get('kind') == 'emulated' else 'native'
        browser = _clean(entry.get('browser'))
        devices.append({
            'id': _clean(entry.get('id')),
            'name': _clean(entry.get('name')),
            'version': _clean(entry.get('version')),
            'kind': kind,
            'browser': browser if kind == 'emulated' and browser in browser_ids else '',
            'mobileBrowser': _clean(entry.get('mobileBrowser')) if kind == 'native' else '',
        })

    notes = [
        {'id': _clean(entry.get('id')), 'source': entry.get('source'), 'text': _clean(entry.get('text'))}
        for entry in _list(source.get('notes'))
        if keep(entry) and _clean(entry.get('text')) and entry.get('source') in NOTE_SOURCES
    ]

    def linked(group):
        return [
            {
                'id': _clean(entry.get('id')),
                'name': _clean(entry.get('name')),
                'version': _clean(entry.get('version')),
                'browsers': _unique_links(_list(entry.get('browsers')), browser_ids),
            }
            for entry in _list(source.get(group)) if keep(entry) and _clean(entry.get('name'))
        ]

    at = linked('at')
    tools = linked('tools')
    return {'browsers': browsers, 'at': at, 'tools': tools, 'devices': devices, 'notes': notes}


def has_entries(record):
    source = normalise(record)
    return any(source[group] for group in GROUPS) or bool(source['notes'])


def entry_label(entry):
    """"Chrome 131", "VoiceOver on macOS": the name with its version."""
    if not isinstance(entry, dict):
        return ''
    return ' '.join(part for part in (_clean(entry.get('name')), _clean(entry.get('version'))) if part)


def join_words(items):
    """"Chrome, Edge and Firefox", as WorkbenchUtils.joinWords joins."""
    names = [str(item).strip() for item in items if item is not None and str(item).strip()]
    if len(names) < 2:
        return names[0] if names else ''
    return ', '.join(names[:-1]) + ' and ' + names[-1]


def browser_names(source, ids):
    by_id = {entry['id']: entry['name'] for entry in source['browsers']}
    return [by_id[link] for link in ids if link in by_id]


def device_phrase(source, device, words):
    label = entry_label(device)
    if device['kind'] == 'emulated':
        names = browser_names(source, [device['browser']])
        if names:
            return f"{label} {words['emulatedIn']} {names[0]}"
        return f"{label} ({words['emulated']})"
    if device['mobileBrowser']:
        return f"{label} {words['with']} {device['mobileBrowser']}"
    return label


def report_version(value, mode):
    version = _clean(value)
    if mode == 'none':
        return ''
    main = re.match(r'^v?[0-9]+', version, re.I)
    return main.group() if mode == 'main' and main else version


def assistive_version_mode(name, presentation):
    if re.search(r'\bbraille\b', name, re.I | re.ASCII):
        return presentation.get('brailleVersions')
    if re.search(r'^(?:JAWS|NVDA|Narrator|VoiceOver|TalkBack|Orca)\b|\bscreen reader\b', name, re.I | re.ASCII):
        return presentation.get('screenReaderVersions')
    return 'full'


def report_lines(record, words, join, note=None, presentation=None):
    """The lines the baseline lists, one per group that has entries:
    [{'group', 'label', 'items', 'text'}]. `words` carries 'labels' (one per
    group) and the joining words 'with', 'emulatedIn', 'emulated', 'ios'
    and 'android'; `join` joins a list of browser names, and `note`, when
    given, tidies a note's text for print."""
    source = normalise(record)

    presentation = presentation or {}

    def with_browsers(entry):
        names = browser_names(source, entry['browsers'])
        return f"{entry_label(entry)} {words['with']} {join(names)}" if names else entry_label(entry)

    def note_item(entry):
        text = (note(entry['text']) if note else '') or entry['text']
        return f"{words[entry['source']]} ({text})"

    groups = {
        'browsers': [entry_label(dict(entry, version=report_version(entry['version'], presentation.get('browserVersions'))))
                     for entry in source['browsers']],
        'at': [with_browsers(dict(entry, version=report_version(entry['version'], assistive_version_mode(entry['name'], presentation))))
               for entry in source['at']],
        'tools': [with_browsers(entry) for entry in source['tools']],
        'devices': [device_phrase(source, device, words) for device in source['devices']]
        + [note_item(entry) for entry in source['notes']],
    }
    lines = []
    for group in GROUPS:
        if groups[group]:
            label = words['labels'].get(group) or group
            lines.append({'group': group, 'label': label, 'items': groups[group],
                          'text': f"{label}: {', '.join(groups[group])}"})
    return lines


def baseline_lines(lines, assistive_tech_line):
    """The baseline's printed lines from report_lines, or None when there
    are none, which keeps the template's own lines. A record with no
    assistive technology still prints `assistive_tech_line`, after the
    browsers and before the other groups."""
    if not lines:
        return None
    texts = [line['text'] for line in lines]
    if not any(line['group'] == 'at' for line in lines):
        at = next((index for index, line in enumerate(lines) if line['group'] != 'browsers'), len(texts))
        texts.insert(at, assistive_tech_line)
    return texts

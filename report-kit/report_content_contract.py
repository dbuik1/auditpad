#!/usr/bin/env python3
"""Load and strictly validate the shared Auditpad report-content contract."""

import importlib.util
import json
import os
import re

import fettle_overlay


REPORT_CONTENT_CONTRACT_PATH = os.path.join(
    os.path.dirname(os.path.abspath(__file__)),
    'report-content-contract.json',
)

PROSE_TOKENS = {
    'completionMarker': [],
    'missingDescription': [],
    'siteWideLabel': [],
    'pageNotRecordedLabel': [],
    'intro': ['target', 'tools'],
    'limitations': [],
    'findingsSingular': ['tool'],
    'findingsPlural': ['tool'],
    'noErrors': ['tool'],
    'screenshot': ['context'],
    'screenshotNumbered': ['number', 'context'],
    'screenshotAlt': ['context'],
}
SEVERITY_PROSE_TOKENS = {
    'findingSeverity': ['severity'],
}
BROWSER_PROSE_TOKENS = {
    'allObserved': [],
    'selectedObserved': ['browsers'],
    'provenanceDiffered': ['observed', 'missing'],
    'breadth': [],
    'tested': ['browsers', 'breadth'],
}
MANUAL_PROSE_TOKENS = {
    'scopeChecked': ['scope'],
    'testingCovered': ['scope'],
    'pageReference': ['pages'],
    'affectedComponent': ['component'],
    'userImpact': ['impact'],
    'observedBehaviour': ['observed'],
    'foundOn': ['pages'],
    'componentWas': ['component'],
}


def _fail(path, message):
    raise ValueError(f'{path} {message}')


def _exact_keys(value, expected, path):
    if not isinstance(value, dict):
        _fail(path, 'must be an object.')
    actual = sorted(value)
    wanted = sorted(expected)
    if actual != wanted:
        _fail(path, f"must contain exactly: {', '.join(wanted)}.")


def _non_empty_string(value, path):
    if not isinstance(value, str) or not value.strip():
        _fail(path, 'must be a non-empty string.')


def _positive_integer(value, path):
    if isinstance(value, bool) or not isinstance(value, int) or value < 1:
        _fail(path, 'must be a positive integer.')


def _unique_strings(value, path, allow_empty=False, case_insensitive=False):
    if not isinstance(value, list) or (not allow_empty and not value):
        _fail(path, 'must be an array.' if allow_empty else 'must be a non-empty array.')
    seen = set()
    for index, item in enumerate(value):
        _non_empty_string(item, f'{path}[{index}]')
        key = item.strip().lower() if case_insensitive else item
        if key in seen:
            _fail(path, f'contains duplicate value {item}.')
        seen.add(key)
    return seen


def _exact_sequence(value, expected, path):
    _unique_strings(value, path)
    if value != expected:
        _fail(path, f"must be ordered as: {', '.join(expected)}.")


# The report groups its detailed findings into the twelve test areas. An
# `area` anchor names one of them by its printed number; a `section` anchor
# names a report section outside the findings chapter, so a check whose answer
# belongs there (the accessibility-statement checks) still has one home.
REPORT_AREA_COUNT = 12
REPORT_SECTIONS = ('accessibility-statement-inputs',)


def _validate_anchor(anchor, path):
    kind = anchor.get('kind') if isinstance(anchor, dict) else None
    expected = {
        'area': ['kind', 'area'],
        'section': ['kind', 'section'],
    }.get(kind, [])
    _exact_keys(anchor, expected, path)
    if kind not in ('area', 'section'):
        _fail(f'{path}.kind', 'is not supported.')
    if kind == 'area':
        _positive_integer(anchor['area'], f'{path}.area')
        if anchor['area'] > REPORT_AREA_COUNT:
            _fail(f'{path}.area', f'must not exceed {REPORT_AREA_COUNT}.')
    if kind == 'section' and anchor['section'] not in REPORT_SECTIONS:
        _fail(f'{path}.section', f"must be one of: {', '.join(REPORT_SECTIONS)}.")


def _anchor_identity(anchor):
    return '\x1f'.join(str(value) for value in (
        anchor['kind'],
        anchor.get('area', ''),
        anchor.get('section', ''),
    ))


def validate_report_content_contract(value):
    # The shipped contract carries the assistive technologies the report can
    # name; a format's own contract may leave them out.
    optional = ['assistiveTechnologies'] if isinstance(value, dict) and 'assistiveTechnologies' in value else []
    _exact_keys(value, ['schema', 'schemaVersion', 'manual', 'browser', 'automated', 'severity'] + optional, 'contract')
    if optional:
        _unique_strings(value['assistiveTechnologies'], 'contract.assistiveTechnologies')
    if value['schema'] != 'fettle-report-content':
        _fail('contract.schema', 'must be fettle-report-content.')
    if value['schemaVersion'] != 2:
        _fail('contract.schemaVersion', 'must be 2.')

    manual = value['manual']
    _exact_keys(manual, ['areas', 'fieldOrder', 'prose'], 'contract.manual')
    if not isinstance(manual['areas'], list) or not manual['areas']:
        _fail('contract.manual.areas', 'must be a non-empty array.')
    area_ids = set()
    area_labels = set()
    anchors = set()
    question_ids = set()
    for index, area in enumerate(manual['areas']):
        path = f'contract.manual.areas[{index}]'
        _exact_keys(area, ['id', 'label', 'anchor', 'questionIds'], path)
        _non_empty_string(area['id'], f'{path}.id')
        _non_empty_string(area['label'], f'{path}.label')
        if not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*', area['id']):
            _fail(f'{path}.id', 'must be a lower-case kebab-case identifier.')
        if area['id'] in area_ids:
            _fail('contract.manual.areas', f"contains duplicate id {area['id']}.")
        if area['label'] in area_labels:
            _fail('contract.manual.areas', f"contains duplicate label {area['label']}.")
        area_ids.add(area['id'])
        area_labels.add(area['label'])
        _validate_anchor(area['anchor'], f'{path}.anchor')
        anchor_key = _anchor_identity(area['anchor'])
        if anchor_key in anchors:
            _fail('contract.manual.areas', f'contains duplicate anchor {anchor_key}.')
        anchors.add(anchor_key)
        _unique_strings(area['questionIds'], f'{path}.questionIds', allow_empty=True)
        for question_id in area['questionIds']:
            if not re.fullmatch(r'q-[a-z0-9-]+', question_id):
                _fail(f'{path}.questionIds', f'contains invalid question id {question_id}.')
            if question_id in question_ids:
                _fail('contract.manual.areas', f'maps question {question_id} more than once.')
            question_ids.add(question_id)
    areas_seen = sorted(
        area['anchor']['area'] for area in manual['areas'] if area['anchor']['kind'] == 'area'
    )
    if areas_seen != list(range(1, REPORT_AREA_COUNT + 1)):
        _fail('contract.manual.areas', f'must carry each of the {REPORT_AREA_COUNT} test areas exactly once.')
    _exact_keys(manual['fieldOrder'], ['na', 'pass', 'fail'], 'contract.manual.fieldOrder')
    _exact_sequence(manual['fieldOrder']['na'], ['reason', 'caveat', 'details', 'browserNote'], 'contract.manual.fieldOrder.na')
    _exact_sequence(manual['fieldOrder']['pass'], ['scope', 'result', 'caveat', 'details', 'browserNote'], 'contract.manual.fieldOrder.pass')
    _exact_sequence(manual['fieldOrder']['fail'], ['pages', 'component', 'impact', 'observed', 'details', 'browserImpact', 'browserNote'], 'contract.manual.fieldOrder.fail')
    _exact_keys(manual['prose'], list(MANUAL_PROSE_TOKENS), 'contract.manual.prose')
    for key, expected_tokens in MANUAL_PROSE_TOKENS.items():
        path = f'contract.manual.prose.{key}'
        text = manual['prose'][key]
        _non_empty_string(text, path)
        tokens = sorted(re.findall(r'\{([a-z][a-zA-Z0-9]*)\}', text))
        if tokens != sorted(expected_tokens):
            expected = ', '.join(sorted(expected_tokens)) or '(none)'
            _fail(path, f'must contain exactly these tokens: {expected}.')

    browser = value['browser']
    _exact_keys(browser, ['aliases', 'customisationOrder', 'prose'], 'contract.browser')
    if not isinstance(browser['aliases'], list) or not browser['aliases']:
        _fail('contract.browser.aliases', 'must be a non-empty array.')
    browser_keys = set()
    browser_aliases = set()
    short_labels = set()
    report_labels = set()
    for index, record in enumerate(browser['aliases']):
        path = f'contract.browser.aliases[{index}]'
        _exact_keys(record, ['key', 'aliases', 'shortLabel', 'reportLabel'], path)
        _non_empty_string(record['key'], f'{path}.key')
        _non_empty_string(record['shortLabel'], f'{path}.shortLabel')
        _non_empty_string(record['reportLabel'], f'{path}.reportLabel')
        if not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*', record['key']):
            _fail(f'{path}.key', 'must be a lower-case kebab-case identifier.')
        if record['key'] in browser_keys:
            _fail('contract.browser.aliases', f"contains duplicate key {record['key']}.")
        browser_keys.add(record['key'])
        aliases = _unique_strings(record['aliases'], f'{path}.aliases', case_insensitive=True)
        if record['key'] not in aliases:
            _fail(f'{path}.aliases', 'must include the browser key.')
        duplicate_aliases = aliases.intersection(browser_aliases)
        if duplicate_aliases:
            _fail('contract.browser.aliases', f'contains duplicate alias {sorted(duplicate_aliases)[0]}.')
        browser_aliases.update(aliases)
        short_label = record['shortLabel'].lower()
        report_label = record['reportLabel'].lower()
        if short_label in short_labels:
            _fail('contract.browser.aliases', f"contains duplicate short label {record['shortLabel']}.")
        if report_label in report_labels:
            _fail('contract.browser.aliases', f"contains duplicate report label {record['reportLabel']}.")
        short_labels.add(short_label)
        report_labels.add(report_label)
    _exact_sequence(browser['customisationOrder'], [record['key'] for record in browser['aliases']], 'contract.browser.customisationOrder')
    _exact_keys(browser['prose'], list(BROWSER_PROSE_TOKENS), 'contract.browser.prose')
    for key, expected_tokens in BROWSER_PROSE_TOKENS.items():
        path = f'contract.browser.prose.{key}'
        text = browser['prose'][key]
        _non_empty_string(text, path)
        tokens = sorted(re.findall(r'\{([a-z][a-zA-Z0-9]*)\}', text))
        if tokens != sorted(expected_tokens):
            expected = ', '.join(sorted(expected_tokens)) or '(none)'
            _fail(path, f'must contain exactly these tokens: {expected}.')

    automated = value['automated']
    _exact_keys(
        automated,
        ['findingFieldOrder', 'screenshotContextOrder', 'scopeOrder', 'tools', 'wcag', 'prose'],
        'contract.automated',
    )
    _exact_sequence(automated['findingFieldOrder'], ['scope', 'description', 'criteria'], 'contract.automated.findingFieldOrder')
    _exact_sequence(automated['screenshotContextOrder'], ['scope', 'tool', 'criteria'], 'contract.automated.screenshotContextOrder')
    _exact_sequence(automated['scopeOrder'], ['site-wide', 'page'], 'contract.automated.scopeOrder')

    tools = automated['tools']
    if not isinstance(tools, list) or not tools:
        _fail('contract.automated.tools', 'must be a non-empty array.')
    tool_keys = set()
    tool_labels = set()
    for index, tool in enumerate(tools):
        path = f'contract.automated.tools[{index}]'
        _exact_keys(tool, ['key', 'label', 'url'], path)
        _non_empty_string(tool['key'], f'{path}.key')
        _non_empty_string(tool['label'], f'{path}.label')
        _non_empty_string(tool['url'], f'{path}.url')
        key = tool['key'].lower()
        label = tool['label'].lower()
        if key in tool_keys:
            _fail('contract.automated.tools', f"contains duplicate key {tool['key']}.")
        if label in tool_labels:
            _fail('contract.automated.tools', f"contains duplicate label {tool['label']}.")
        if not tool['url'].startswith('https://'):
            _fail(f'{path}.url', 'must use HTTPS.')
        tool_keys.add(key)
        tool_labels.add(label)

    wcag = automated['wcag']
    _exact_keys(wcag, ['baseUrl', 'anchorStripCharacters'], 'contract.automated.wcag')
    _non_empty_string(wcag['baseUrl'], 'contract.automated.wcag.baseUrl')
    if not wcag['baseUrl'].startswith('https://'):
        _fail('contract.automated.wcag.baseUrl', 'must use HTTPS.')
    _unique_strings(wcag['anchorStripCharacters'], 'contract.automated.wcag.anchorStripCharacters')
    for index, character in enumerate(wcag['anchorStripCharacters']):
        if len(character) != 1:
            _fail(f'contract.automated.wcag.anchorStripCharacters[{index}]', 'must contain one character.')

    prose = automated['prose']
    _exact_keys(prose, list(PROSE_TOKENS), 'contract.automated.prose')
    for key, expected_tokens in PROSE_TOKENS.items():
        path = f'contract.automated.prose.{key}'
        text = prose[key]
        _non_empty_string(text, path)
        tokens = sorted(re.findall(r'\{([a-z][a-zA-Z0-9]*)\}', text))
        if tokens != sorted(expected_tokens):
            expected = ', '.join(sorted(expected_tokens)) or '(none)'
            _fail(path, f'must contain exactly these tokens: {expected}.')

    # Per-finding severity. The block names the report formats that print it,
    # so a format whose own contract carries no severity block is excluded
    # by data rather than by a hard-coded id, and the finding
    # order it declares is the shared automated order with severity appended.
    severity = value['severity']
    _exact_keys(severity, ['kits', 'levels', 'findingFieldOrder', 'prose'], 'contract.severity')
    _unique_strings(severity['kits'], 'contract.severity.kits')
    for index, kit_id in enumerate(severity['kits']):
        if not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*', kit_id):
            _fail(f'contract.severity.kits[{index}]', 'must be a lower-case kebab-case identifier.')
    if not isinstance(severity['levels'], list) or not severity['levels']:
        _fail('contract.severity.levels', 'must be a non-empty array.')
    severity_ids = set()
    severity_labels = set()
    for index, level in enumerate(severity['levels']):
        path = f'contract.severity.levels[{index}]'
        _exact_keys(level, ['id', 'label'], path)
        _non_empty_string(level['id'], f'{path}.id')
        _non_empty_string(level['label'], f'{path}.label')
        if not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*', level['id']):
            _fail(f'{path}.id', 'must be a lower-case kebab-case identifier.')
        if level['id'] in severity_ids:
            _fail('contract.severity.levels', f"contains duplicate id {level['id']}.")
        if level['label'].lower() in severity_labels:
            _fail('contract.severity.levels', f"contains duplicate label {level['label']}.")
        severity_ids.add(level['id'])
        severity_labels.add(level['label'].lower())
    _exact_sequence(
        severity['findingFieldOrder'],
        list(automated['findingFieldOrder']) + ['severity'],
        'contract.severity.findingFieldOrder',
    )
    _exact_keys(severity['prose'], list(SEVERITY_PROSE_TOKENS), 'contract.severity.prose')
    for key, expected_tokens in SEVERITY_PROSE_TOKENS.items():
        path = f'contract.severity.prose.{key}'
        text = severity['prose'][key]
        _non_empty_string(text, path)
        tokens = sorted(re.findall(r'\{([a-z][a-zA-Z0-9]*)\}', text))
        if tokens != sorted(expected_tokens):
            expected = ', '.join(sorted(expected_tokens)) or '(none)'
            _fail(path, f'must contain exactly these tokens: {expected}.')
    return value


def load_report_content_contract(path=REPORT_CONTENT_CONTRACT_PATH):
    with open(path, encoding='utf-8') as source:
        contract = json.load(source)
    return validate_report_content_contract(contract)


REPORT_CONTENT_CONTRACT = load_report_content_contract()


# ---- Overlay report kits ----
# Report formats beyond the ones report-kits.json lists live in a private
# overlay checkout, never in this folder: an organisation's own report
# structure must not travel with the public generator. fettle_overlay.py
# says where the overlay is. Each kit is a folder under
# <overlay>/report-kit/kits/ holding a kit.json record and the Python module
# that record names.

OVERLAY_ENV = fettle_overlay.OVERLAY_ENV
OVERLAY_SIBLING = fettle_overlay.OVERLAY_SIBLING
OVERLAY_KITS_PATH = ('report-kit', 'kits')
KIT_RECORD_FILE = 'kit.json'
KIT_RECORD_SCHEMA = 'fettle-report-kit'
KIT_ID_PATTERN = r'[a-z0-9]+(?:-[a-z0-9]+)*'


def overlay_root(environ=None):
    """The overlay folder, or None when there is none to read."""
    return fettle_overlay.overlay_root(environ)


def overlay_kit_records(root=None, environ=None):
    """Every overlay kit record, each with the folder it was read from."""
    root = overlay_root(environ) if root is None else root
    if not root:
        return []
    kits_dir = os.path.join(root, *OVERLAY_KITS_PATH)
    if not os.path.isdir(kits_dir):
        return []
    records = []
    for name in sorted(os.listdir(kits_dir)):
        record_path = os.path.join(kits_dir, name, KIT_RECORD_FILE)
        if not os.path.isfile(record_path):
            continue
        with open(record_path, encoding='utf-8') as source:
            record = json.load(source)
        if not isinstance(record, dict) or record.get('schema') != KIT_RECORD_SCHEMA or record.get('schemaVersion') != 1:
            raise ValueError(f'{record_path} is not a version 1 {KIT_RECORD_SCHEMA} record.')
        if not isinstance(record.get('module'), str) or not record['module'].endswith('.py'):
            raise ValueError(f'{record_path} names no Python module for its report format.')
        records.append(dict(record, directory=os.path.dirname(record_path)))
    return records


def load_kit_module(record):
    """Import the module an overlay kit record names, from its own folder."""
    path = os.path.join(record['directory'], record['module'])
    if not os.path.isfile(path):
        raise ValueError(f"The report format {record.get('id')} names a module that is not there: {path}")
    name = 'fettle_overlay_kit_' + re.sub(r'[^a-z0-9_]', '_', str(record.get('id') or 'kit'))
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

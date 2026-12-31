#!/usr/bin/env python3
"""Shared report-content contract: Python loader and runtime sync proof."""

import copy
import json
import os
import re
import sys


ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
KIT = os.path.join(ROOT, 'report-kit')
if KIT not in sys.path:
    sys.path.insert(0, KIT)

import generate_report
from report_content_contract import REPORT_CONTENT_CONTRACT, validate_report_content_contract


failures = 0


def check(ok, label):
    global failures
    if ok:
        print(f'  OK {label}')
    else:
        failures += 1
        print(f'  FAIL {label}', file=sys.stderr)


def rejects(mutator, label):
    value = copy.deepcopy(REPORT_CONTENT_CONTRACT)
    mutator(value)
    rejected = False
    try:
        validate_report_content_contract(value)
    except ValueError:
        rejected = True
    check(rejected, label)


def declared_generator_mappings(contract):
    areas = {}
    sections = {}
    labels = {}
    for area in contract['manual']['areas']:
        anchor = area['anchor']
        question_ids = area['questionIds']
        if anchor['kind'] == 'area':
            areas[anchor['area']] = question_ids
            labels[anchor['area']] = area['label']
        elif anchor['kind'] == 'section':
            sections[anchor['section']] = question_ids
    return areas, sections, labels


print('Shared report-content contract (Python)')
with open(os.path.join(KIT, 'report-content-contract.json'), encoding='utf-8') as source:
    canonical = json.load(source)
with open(os.path.join(ROOT, 'app', 'report-content-contract.js'), encoding='utf-8') as source:
    javascript_source = source.read()
match = re.search(r'FETTLE_REPORT_CONTENT_CONTRACT_JSON\s*=\s*String\.raw`([\s\S]*?)`;', javascript_source)
javascript_contract = json.loads(match.group(1)) if match else None

check(REPORT_CONTENT_CONTRACT['schema'] == 'fettle-report-content' and REPORT_CONTENT_CONTRACT['schemaVersion'] == 2, 'Python loads the versioned canonical contract directly')
check(REPORT_CONTENT_CONTRACT == canonical, 'the Python representation matches the canonical JSON')
check(javascript_contract == canonical, 'the JavaScript and Python representations are synchronised')
# The browser ships the one shipped contract; any further format's contract
# arrives as a supplied document, never as an embed in this file.
check(len(re.findall(r'String\.raw`', javascript_source)) == 1,
      'the JavaScript contract module embeds the shipped contract alone')
check(not os.path.exists(os.path.join(KIT, 'kits')),
      'no further format contract sits in the public report kit')

areas, sections, labels = declared_generator_mappings(REPORT_CONTENT_CONTRACT)
check(generate_report.REPORT_MANUAL_AREAS == REPORT_CONTENT_CONTRACT['manual']['areas'], 'Python consumes manual report areas from the shared contract')
check(areas == generate_report.AREA_QIDS, 'Python derives the twelve area anchors from the shared contract')
check(sections == generate_report.SECTION_QIDS, 'Python derives the section anchors from the shared contract')
check(labels == generate_report.AREA_LABELS, 'Python derives the area headings from the shared contract')
check(sorted(areas) == list(range(1, 13)), 'the contract carries each of the twelve test areas exactly once')
check(set(generate_report.REQUIRED_HEADING_2[:6]) == {
    'Document control', 'Executive summary', 'Scope and conformance target',
    'Methodology', 'Sample', 'Conformance summary',
}, 'the generator requires the sections that precede the findings')
check(generate_report.REQUIRED_HEADING_2[-3:] == ('Areas to follow up', 'Accessibility statement inputs', 'Appendices'),
      'the generator requires the sections that follow the findings')
check(generate_report.REPORT_MANUAL_PROSE == REPORT_CONTENT_CONTRACT['manual']['prose'], 'Python consumes manual report prose from the shared contract')
check(generate_report.REPORT_BROWSER_CONTRACT == REPORT_CONTENT_CONTRACT['browser'], 'Python consumes browser naming and prose from the shared contract')

declared_links = {tool['label']: tool['url'] for tool in REPORT_CONTENT_CONTRACT['automated']['tools']}
check(declared_links == generate_report.TOOL_LINKS, 'Python derives automated tool metadata from the shared contract')
with open(os.path.join(KIT, 'generate_report.py'), encoding='utf-8') as source:
    generator_source = source.read()
check("REPORT_AUTOMATED_CONTRACT['findingFieldOrder']" in generator_source, 'Python consumes the declared automated finding order')
check("REPORT_AUTOMATED_CONTRACT['screenshotContextOrder']" in generator_source, 'Python consumes the declared screenshot context order')
check("REPORT_AUTOMATED_CONTRACT['scopeOrder']" in generator_source, 'Python consumes the declared scope order')
check("REPORT_CONTENT_CONTRACT['manual']['fieldOrder']['pass']" in generator_source and "REPORT_CONTENT_CONTRACT['manual']['fieldOrder']['fail']" in generator_source, 'Python consumes the declared manual field order')
check(REPORT_CONTENT_CONTRACT['automated']['prose']['limitations'] not in generator_source, 'Python has no duplicate automated limitations prose')
check(REPORT_CONTENT_CONTRACT['browser']['prose']['allObserved'] not in generator_source, 'Python has no duplicate browser-observation prose')

# Per-finding severity: auditor-set, optional, and printed by the formats the
# contract names.
check(REPORT_CONTENT_CONTRACT['severity']['kits'] == ['twelve-area'], 'the contract names the twelve-area format as the one that prints severity')
check([level['label'] for level in REPORT_CONTENT_CONTRACT['severity']['levels']] == ['Critical', 'Serious', 'Moderate', 'Minor'],
      'severity is declared as the four printed terms')
check(REPORT_CONTENT_CONTRACT['severity']['findingFieldOrder'] == REPORT_CONTENT_CONTRACT['automated']['findingFieldOrder'] + ['severity'],
      'the severity finding order is the automated order with severity last')
check(generate_report.REPORT_SEVERITY_CONTRACT == REPORT_CONTENT_CONTRACT['severity'], 'Python consumes severity from the shared contract')
check(generate_report.finding_severity_label({'severity': 'serious'}) == 'Serious'
      and generate_report.finding_severity_label({}) == ''
      and generate_report.finding_severity_label({'severity': 'blocker'}) == '',
      'only a declared severity level resolves to a printed term')
check("severity_contract['prose']['findingSeverity']" in generator_source, 'Python consumes the declared severity line')
check("severity_contract['findingFieldOrder']" in generator_source, 'Python consumes the declared severity finding order')

rejects(lambda value: value.update({'extra': True}), 'an unknown top-level field is rejected')
rejects(lambda value: value.pop('severity'), 'a contract without the severity block is rejected')
rejects(lambda value: value['severity'].update({'extra': True}), 'an unknown severity field is rejected')
rejects(lambda value: value['severity']['levels'][1].update({'id': value['severity']['levels'][0]['id']}), 'a duplicate severity level id is rejected')
rejects(lambda value: value['severity']['levels'][1].update({'label': value['severity']['levels'][0]['label']}), 'a duplicate severity level label is rejected')
rejects(lambda value: value['severity']['findingFieldOrder'].reverse(), 'a severity finding order that is not the automated order plus severity is rejected')
rejects(lambda value: value['severity']['kits'].append('Twelve Area'), 'a severity format id that is not a kebab-case identifier is rejected')
rejects(lambda value: value['severity']['prose'].update({'findingSeverity': 'Severity recorded.'}), 'a severity line without its interpolation token is rejected')
rejects(lambda value: value['manual']['areas'][0].update({'extra': True}), 'an unknown manual-area field is rejected')
rejects(lambda value: value['manual']['areas'][1]['questionIds'].append(value['manual']['areas'][0]['questionIds'][0]), 'a question mapped to two report areas is rejected')
rejects(lambda value: value['manual']['areas'][0]['anchor'].update({'kind': 'heading'}), 'an unknown anchor kind is rejected')
rejects(lambda value: value['manual']['areas'][0]['anchor'].update({'area': 13}), 'an area number beyond the twelve test areas is rejected')
rejects(lambda value: value['manual']['areas'].pop(0), 'a contract missing one of the twelve test areas is rejected')
rejects(lambda value: value['manual']['areas'][-1]['anchor'].update({'section': 'nowhere'}), 'an unknown report section is rejected')
rejects(lambda value: value['manual']['fieldOrder']['fail'].reverse(), 'a changed manual field order is rejected')
rejects(lambda value: value['manual']['prose'].update({'pageReference': 'Pages checked.'}), 'missing manual prose interpolation tokens are rejected')
rejects(lambda value: value['browser']['aliases'][1]['aliases'].append('chrome'), 'a browser alias mapped twice is rejected')
rejects(lambda value: value['browser']['customisationOrder'].reverse(), 'a changed browser order is rejected')
rejects(lambda value: value['browser']['prose'].update({'selectedObserved': 'Observed in browsers.'}), 'missing browser prose interpolation tokens are rejected')
rejects(lambda value: value['automated']['findingFieldOrder'].reverse(), 'a changed automated field order is rejected')
rejects(lambda value: value['automated']['tools'][1].update({'url': 'http://example.test/'}), 'non-HTTPS tool metadata is rejected')
rejects(lambda value: value['automated']['prose'].update({'intro': 'Automated testing completed.'}), 'missing prose interpolation tokens are rejected')
rejects(lambda value: value['automated']['prose'].update({'noErrors': value['automated']['prose']['noErrors'] + ' {count}'}), 'undeclared prose interpolation tokens are rejected')

# The Python generator finds tools in a tested check's notes from the
# assistive technologies the shipped contract carries, so a tool the
# Scanner offers, Narrator among them, is named in both report engines.
contract_tools = REPORT_CONTENT_CONTRACT.get('assistiveTechnologies')
check(isinstance(contract_tools, list) and 'Narrator' in contract_tools,
      'the shipped contract carries the assistive technologies Auditpad offers, Narrator among them')
check(isinstance(contract_tools, list) and tuple(generate_report.ASSISTIVE_TECH_NAMES) == tuple(contract_tools),
      'the generator names tools from the shipped contract\'s list')

if failures:
    suffix = '' if failures == 1 else 's'
    print(f'\n{failures} report-content contract check{suffix} failed.', file=sys.stderr)
    raise SystemExit(1)
print('\nAll Python report-content contract checks passed.')
raise SystemExit(0)

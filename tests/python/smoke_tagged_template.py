#!/usr/bin/env python3
"""Focused smoke checks for deterministic tagged-template generation."""

import sys
import tempfile
from pathlib import Path
from unittest.mock import patch
import zipfile


ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / 'report-kit'
sys.path.insert(0, str(KIT))

from make_tagged_template import (  # noqa: E402
    DEFAULT_INPUT,
    FIXED_ZIP_TIMESTAMP,
    generate_tagged_template,
    normalised_ooxml_parts,
)


def assert_ok(condition, message):
    if not condition:
        raise AssertionError(message)
    print('PASS:', message)


def main():
    tracked = KIT / 'report_template_tagged.docx'
    handles = [
        tempfile.NamedTemporaryFile(
            prefix='.tagged-template-smoke-',
            suffix='.docx',
            dir=ROOT,
            delete=False,
        )
        for _ in range(3)
    ]
    first, second, repacked = (Path(handle.name) for handle in handles)
    for handle in handles:
        handle.close()

    try:
        with patch('tempfile.mktemp', side_effect=AssertionError('unsafe temporary path used')):
            generate_tagged_template(DEFAULT_INPUT, first)
            generate_tagged_template(DEFAULT_INPUT, second)

        assert_ok(first.read_bytes() == second.read_bytes(), 'repeated generation is byte-identical')
        with zipfile.ZipFile(first) as source, zipfile.ZipFile(repacked, 'w') as target:
            for member in reversed(source.infolist()):
                target.writestr(member.filename, source.read(member))
        assert_ok(first.read_bytes() != repacked.read_bytes(), 'repacked fixture changes ZIP metadata and order')
        assert_ok(
            normalised_ooxml_parts(first) == normalised_ooxml_parts(repacked),
            'OOXML normalisation ignores ZIP metadata and order',
        )
        assert_ok(
            normalised_ooxml_parts(first) == normalised_ooxml_parts(tracked),
            'clean generation matches the tracked template after OOXML normalisation',
        )

        with zipfile.ZipFile(first) as package:
            members = package.infolist()
            assert_ok(
                [member.filename for member in members] == sorted(member.filename for member in members),
                'package parts have deterministic order',
            )
            assert_ok(
                all(member.date_time == FIXED_ZIP_TIMESTAMP for member in members),
                'package parts have deterministic timestamps',
            )
            assert_ok(
                not any(member.filename.lower().startswith('word/comments') for member in members),
                'comment parts are absent',
            )
            assert_ok(
                not any(member.filename.lower().startswith('word/footer') for member in members),
                'footer parts are absent',
            )
            assert_ok(
                b'footerReference' not in package.read('word/document.xml'),
                'no section references a footer',
            )

        residue = list(ROOT.glob('.tagged-template-smoke-*.tmp'))
        assert_ok(not residue, 'secure temporary files are removed')
        print('All tagged-template checks passed')
        return 0
    finally:
        first.unlink(missing_ok=True)
        second.unlink(missing_ok=True)
        repacked.unlink(missing_ok=True)


if __name__ == '__main__':
    sys.exit(main())

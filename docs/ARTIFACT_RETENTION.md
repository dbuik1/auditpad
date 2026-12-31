# Artefact retention

Keep exports, generated reports, local examples and build output out of
commits and distributions. An ignore rule protects staging. Inspect,
move or remove local evidence only with approval for the exact paths.

Use synthetic audits and evidence in development. Keep identifying
contacts, URLs, page content and screenshots out of tests, documentation,
logs and distributions.

## Protected source

| Path | Rule |
| --- | --- |
| `report-kit/report_template_master.docx` | Retain as the report template source. Edit through the template pipeline. |
| `report-kit/report_template_tagged.docx` | Regenerate through the template pipeline. |
| `tests/fixtures/converted-report-example.json` | Keep the fixture synthetic. Regenerate it if the converter contract changes. |
| `app/question-bank.js` | Use this as the shared checklist source and preserve question identifiers. |
| `extension/shared/question-bank.js` | Keep this byte-identical to the source in `app/`. |
| `app/workbench-question-pack.js` | Use this for shared question pack composition. |
| `extension/shared/workbench-question-pack.js` | Keep this byte-identical to the source in `app/`. |
| `docs/DESIGN_DECISIONS.md` | Keep the contributor rules current. |

## Staging protection scope

Root ignore rules protect dated Scanner and Workbench exports, including
older report filenames. Keep general JSON files and synthetic fixtures
available for source control.

| Path | Rule |
| --- | --- |
| `generated-reports/` | Keep generated reports and evidence local. |
| `Web report examples/` | Keep local reference evidence outside staging and packages. |
| `dist/` | Keep generated packages outside staging. |
| `local/` | Keep private inputs outside staging and repository scans. |
| `vendor/pyodide/` | Keep any old downloaded runtime outside staging. This directory holds no audit evidence. |

The [neutral-content smoke](../tests/js/smoke_neutral_content.js)
checks repository text for identifying contact details and hostnames.

# Sample audit fixtures

`tests/fixtures/sample-interface-audit.json` is a reusable website-audit fixture for testing the Auditpad Workbench interface.

`tests/fixtures/sample-application-audit.json` is a populated application-audit fixture. It keeps page names for context but leaves page URLs blank, showing the intended application workflow where URLs are optional.

`tests/fixtures/sample-full-functionality-audit.json` is a fictional, fuller website-audit fixture for broad interface testing. It deliberately mixes passing, failing and not-applicable answers, automated findings, screenshot placeholders, Guided Page Scan completion state, element inventory hints, browser impact notes, follow-up actions and final-review warnings.

Select **Tools › Open a file**, choose one of these files, and select **Open this audit**. The Workbench reloads and confirms which audit is open.

The samples are fictional. They are designed to exercise:

- guided and linear modes
- pass, fail and N/A report editors
- structured and prose report previews
- mobile, magnification and assistive technology guided stages
- automated findings
- screenshot evidence controls
- page tagging and element inventory hints
- final review warnings and Fix actions
- Word report generation
- a WCAG-EM method record (why each page is in the sample, one complete process and the conformance requirements), so the method record CSV and EARL exports work on it

The website fixture keeps some deliberate warnings so the review queue has useful content to test. The application fixture is more fully completed and should be useful when you want a populated import with fewer setup gaps.

For report-output checks, generate both styles:

```powershell
node tools\generate-report.js tests\fixtures\sample-interface-audit.json $env:TEMP\sample-structured.docx
node tools\generate-report.js tests\fixtures\sample-application-audit.json $env:TEMP\application-structured.docx
```

To check prose style, export/import the same sample after changing `preferences.reportTextStyle` to `prose`, or create a temporary copy with that preference changed. Structured output should keep field labels such as `Affected component:` as separate paragraphs; prose output should join those fields into narrative paragraphs.

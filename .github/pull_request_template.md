<!--
Never include client data or anything from an audited website: no audit
exports, generated reports, screenshots, web addresses of audited sites,
page content, names, contact details or API keys – in the code, the
tests, the fixtures or this description. Use invented content only.
-->

**What this changes**

**Why**
Link the issue, if there is one.

**How you checked it**
What you did in a real browser and what you saw, with a screenshot of a
made-up page or audit if the look changed. Add the tests you ran and their results.

**AI tools**
One line if AI wrote a substantial part. Otherwise leave this out.

**Checklist**
- [ ] If this fixes a logic bug, or guards against losing work or leaking a key, I added a test.
- [ ] No existing test was weakened, skipped or deleted.
- [ ] If I changed a shared file, I edited the copy in `app/` and ran `node tools/sync-mirrors.js`.
- [ ] I understand every line and can explain it.
- [ ] If the screen changed, it works with the keyboard alone, at 200% zoom and in light and dark.
- [ ] Interface and documentation text is in British English.
- [ ] Nothing from a real audit is included anywhere in this change.

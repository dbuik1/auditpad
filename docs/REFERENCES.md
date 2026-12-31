# Research references

Papers Auditpad's work draws on, each with a stable key, and the test sets, models and software its
research runs on (the last section). Cite a paper by its key, for example
"[Saifullah2026]", in plans, research logs, decision records and commit messages. The key never
changes once written, even when a later version of the paper appears.

To add a paper: open it, read its results in the full text, and write an entry in the section for
the problem it bears on. Record the version you read, the date you read it, and where each figure
comes from. A preprint stays marked as one until a venue is confirmed on arXiv or by a DOI.

The scanner research keeps its own systematic review under
`research/self-running-scanner/literature/`, with screening ids such as `H02490`. When a paper here
is also screened there, its entry names that id; the review's records stay the authority on its own
inclusion decisions.

Entry fields:

- **Cite as**: authors, year, title, venue or "preprint".
- **Source**: arXiv id with the version read, link, DOI where one exists.
- **Status**: peer reviewed (venue) or preprint (no venue stated on arXiv).
- **Read**: the date of the reading, and whether a second reader checked the figures quoted.
- **Bears on**: the Auditpad work it informs.
- **Finding**: what the paper shows, with the table or section each figure comes from.

## Finding faults that need a human

### Saifullah2026

- **Cite as**: Abu Jafar Saifullah, Tasmia Zerin, Zerina Begum, Kazi Sakib (2026). NavA11y: A Dynamic
  Analysis Approach for WCAG 2.4 Focus-Behavior Evaluation. In Proceedings of the 21st International
  Conference on Evaluation of Novel Approaches to Software Engineering (ENASE 2026), Volume 2,
  pages 1019–1030. SciTePress.
- **Source**: arXiv 2611.41283v1, https://arxiv.org/abs/2611.41283v1; DOI 10.5220/0015045700004015.
  Code said to be at https://github.com/jaf107/NavA11y (not opened; licence unknown).
- **Status**: peer reviewed (ENASE 2026). Scanner review id `H02490`.
- **Read**: 1 December 2026, full text; figures re-checked by a second reader.
- **Bears on**: Scanner focus checks (2.4.3, 2.4.7, 2.4.11, 2.4.13), evaluation datasets, abstaining
  instead of guessing.
- **Finding**: Playwright drives Chromium, presses Tab for focus order (Kendall τ against DOM order,
  fail below 0.90) and focuses each element to compare 22 computed CSS properties before and after a
  300 ms wait (section 3.2.1). 2.4.7 passes on any medium- or high-confidence style change; 2.4.13
  needs 2 CSS px and 3:1 contrast against the unfocused state; obscuration uses a 7 × 7 grid of
  `elementsFromPoint` probes (Tables 2 and 3). No verdict on pages with five or fewer focusable
  elements or a Tab run under 60% coverage; those go to manual review. All 32 assertions right on 22
  labelled pages, 16 built by the authors (section 4.2). On 26 commercial home pages, 2,947 reports;
  1,907 were 2.4.13. The "90% true positives" in the abstract is observed agreement between two raters
  over 541 reports (487 agreed, Table 8); the raters called 519 and 507 reports real (95.9% and 93.7%).

### Chen2026A11yDetectBench

- **Cite as**: Kaiquan Chen, Hang Dong, Bo Qiao, Si Qin, Qingwei Lin, Saravan Rajmohan (2026). Can
  Browser Agents Detect Accessibility Issues? An Interaction-Aware Benchmark for Web Accessibility
  Testing. Preprint.
- **Source**: arXiv 2611.35506v1, https://arxiv.org/abs/2611.35506v1
- **Status**: preprint.
- **Read**: 1 December 2026, full text; figures re-checked by a second reader.
- **Bears on**: evaluating checkers, fault-free control pages, focus detection.
- **Finding**: 686 executable tasks on four WebArena apps, including 121 no-issue controls. Focus is
  the weakest category: best level-2 recall 0.17, level-3 0.10 (Table II discussion). Each task runs
  three times; repeats are aggregated descriptively, not as a powered estimate of run-to-run variance.

### Zhong2026InterA11y

- **Cite as**: Mingyuan Zhong, Mengqi Shi, Davin Win Kyi, Ajit Mallavarapu, Xia Chen, James Fogarty,
  Jacob O. Wobbrock (2026). InterA11y: Interactive Web Accessibility Error Detection with LLM Agents.
  Preprint.
- **Source**: arXiv 2610.39488v1, https://arxiv.org/abs/2610.39488v1; code and data at
  https://github.com/jszh/InterA11y (per arXiv comments).
- **Status**: preprint. Scanner review seed `P000`.
- **Read**: 1 December 2026, full text; figures re-checked by a second reader.
- **Bears on**: Scanner design, per-criterion rubrics with deterministic tools.
- **Finding**: on 197 expert-annotated cases from 54 real pages, recall 79.0% against 44.4% for the
  best LLM-driven baseline, precision 93.1% against 90.3–97.6% for rule-based checkers (abstract).
  Keyboard and focus: 52.7% recall at 8.8% false discovery rate (section 5.3.1).

### Fliti2026FlowA11y

- **Cite as**: Nasr Eddine Fliti, Leisan Kokorina, Florian Tambon, Michael Papadakis (2026). Flow-A11y:
  Flow-Aware Accessibility Testing. Preprint.
- **Source**: arXiv 2607.03100v1, https://arxiv.org/abs/2607.03100v1
- **Status**: preprint.
- **Read**: 1 December 2026, full text; figures re-checked by a second reader.
- **Bears on**: Scanner verdicts backed by recorded focus evidence.
- **Finding**: on 19 real public-web scenarios (17 completed) and 45 dynamic criterion checks, 45.6%
  exact five-way status accuracy against 3.3% for a generic baseline; 41.4% fail precision on 29 fail
  predictions.

### Mishra2026AgenticAuditing

- **Cite as**: Arjun Mishra, Pranav Karthik, Byungjun Bae, Dongwook Yoon (2026). Agentic Web
  Accessibility Auditing: A Criterion-Specific Framework for Translating WCAG Requirements into
  Assessments. Preprint.
- **Source**: arXiv 2609.09379v2, https://arxiv.org/abs/2609.09379v2
- **Status**: preprint.
- **Read**: 1 December 2026, full text; figures re-checked by a second reader.
- **Bears on**: Scanner design, reporting precision and recall per criterion.
- **Finding**: 250 page–criterion records from 24 pages on 11 platforms, labels from expert audit
  reports (78 positive, 172 inferred negative). Per-criterion workers: recall 0.86, precision 0.56;
  axe-core: recall 0.36, precision 0.90. Only 15 of 40 criteria have positive cases; no inter-rater
  reliability reported.

## Evaluating checkers

### Hida2026Variability

- **Cite as**: Gilberto Sussumu Hida, Danilo Monteiro Ribeiro, Erika Yahata (2026). Beyond Accuracy:
  LLM Variability in Evidence Screening for Software Engineering SLRs. Preprint.
- **Source**: arXiv 2604.27006v1, https://arxiv.org/abs/2604.27006v1
- **Status**: preprint (a longer journal version is under review, per arXiv comments).
- **Read**: 1 December 2026, full text; figures re-checked by a second reader.
- **Bears on**: run-to-run variation of model judgements, decision models.
- **Finding**: residual non-determinism even at temperature zero; Gwet AC2 over 5 repeats ranged from
  0.55 (Gemini 2.5 Flash) to 1.0 (Llama 3.3 70B Instruct Turbo Free) (Figure 6).

### Chen2026NoisyJudge

- **Cite as**: Yiqun T. Chen, Sizhu Lu, Sijia Li, Moran Guo, Shengyi Li (2026). Efficient Inference for
  Noisy LLM-as-a-Judge Evaluation. Preprint.
- **Source**: arXiv 2601.05420v1, https://arxiv.org/abs/2601.05420v1
- **Status**: preprint.
- **Read**: 1 December 2026, full text; claim re-checked by a second reader.
- **Bears on**: estimating checker precision from a small hand-labelled set.
- **Finding**: compares measurement-error correction (Rogan–Gladen) with prediction-powered inference
  for a noisy judge plus a small calibration set; PPI-style estimators can have strictly smaller
  asymptotic variance.

### Nicholson2026Drift

- **Cite as**: Claire Nicholson (2026). Quantifying non deterministic drift in large language models.
  Preprint.
- **Source**: arXiv 2601.19934v1, https://arxiv.org/abs/2601.19934v1
- **Status**: preprint.
- **Read**: 1 December 2026, full text; figures re-checked by a second reader.
- **Bears on**: run-to-run variation.
- **Finding**: at temperature 0.0 with exact repeats, gpt-4o-mini gave distinct outputs in 0.240 of
  runs and llama3.1-8b in 0.093 (Table 1).

### Fu2026TokenProbabilities

- **Cite as**: Tairan Fu, Gonzalo Martínez, Javier Conde, Carlos Arriaga, Pedro Reviriego, Xiuyuan Qi,
  Shanshan Liu (2026). Beyond Reproducibility: Token Probabilities Expose Large Language Model
  Nondeterminism. IEEE Transactions on Computers.
- **Source**: arXiv 2601.06118v1, https://arxiv.org/abs/2601.06118v1
- **Status**: peer reviewed (journal reference on arXiv).
- **Read**: 1 December 2026, full text; one reader only.
- **Bears on**: why verdicts near a threshold flip between runs.
- **Finding**: GPU non-determinism moves token probabilities most in the 0.1–0.9 range (abstract).

### Li2026Calibrate

- **Cite as**: Yanran Li (2026). Calibrate, Don't Curate: Label-Efficient Estimation from Noisy LLM
  Judges. Preprint.
- **Source**: arXiv 2605.09702v1, https://arxiv.org/abs/2605.09702v1
- **Status**: preprint.
- **Read**: 1 December 2026, abstract and part of the results; one reader only.
- **Bears on**: combining several checkers.
- **Finding**: with a labelled calibration set, keeping every parseable judge beats keeping only the
  most accurate ones (abstract).

### Mondal2026EvaluatorDrift

- **Cite as**: Joyanta Jyoti Mondal, Mridul Banik, Md. Shifatul Ahsan Apurba, Md Masud Al Mahmud
  (2026). When Can Old Evaluations Certify a New Model? Label-Efficient Release Decisions under
  Evaluator Drift. Preprint.
- **Source**: arXiv 2609.32267v1, https://arxiv.org/abs/2609.32267v1
- **Status**: preprint.
- **Read**: 1 December 2026, full text; one reader only.
- **Bears on**: reusing labels across checker versions.
- **Finding**: old judge error estimates certify a new model only under an explicit assumption about
  how the judge changed (section 7.1).

## Small models and typed decisions

### Nguyen2026ConstrainedDecoding

- **Cite as**: Ngoc Trinh Hung Nguyen, Alonso Silva, Armen Aghasaryan, Mehwish Alam (2026). Constrained
  Decoding: Harmful or Beneficial? Revisiting Its Impact on LLM Performance. Preprint.
- **Source**: arXiv 2610.35328v1, https://arxiv.org/abs/2610.35328v1
- **Status**: preprint.
- **Read**: 1 December 2026, full text; claim re-checked by a second reader.
- **Bears on**: decision models (Jev, Jebadiah), constrained output.
- **Finding**: eleven open models from 1.7B to 32B; with the same prompt and output format,
  constrained decoding matches or beats unconstrained decoding, validity constraints giving gains of
  up to 17.4%. Earlier reported losses came from non-equivalent prompts and output formats.

### Chavan2026SemanticGap

- **Cite as**: Akash Chavan (2026). Constrained Decoding Eliminates Structural Failures in Small LLMs
  but Reveals a Scale-Dependent Semantic Gap. Preprint.
- **Source**: arXiv 2609.23742v1, https://arxiv.org/abs/2609.23742v1; task suite at
  https://github.com/CruiseDevice/small-llm-structured-benchmark (per arXiv comments).
- **Status**: preprint.
- **Read**: 1 December 2026, full text; figures re-checked by a second reader.
- **Bears on**: decision models, small local models.
- **Finding**: on 14 hand-designed tasks, schema validity rose from 78.6–92.9% to 100% for the models
  below 100% unconstrained (Qwen 4B was already at 100%). With XGrammar, Llama 1B scored 0.986 content
  accuracy against 0.777 for unconstrained Llama 3B.

### Dai2026KoaDecision

- **Cite as**: Shenghong Dai, Shiva Kumar Pentyala, Yingchi Liu, Shubham Mehrotra, Suman Banerjee,
  James Zhu, Bin Bi, Sitaram Asur, Phil Mui (2026). Koa-decision: Fast and Consistent Structured
  Decision Making with Generative LLMs. Preprint.
- **Source**: arXiv 2609.36115v2, https://arxiv.org/abs/2609.36115v2
- **Status**: preprint.
- **Read**: 1 December 2026, full text; figures re-checked by a second reader.
- **Bears on**: decision models.
- **Finding**: fine-tuned Gemma 4 26B (Koa-decision) reached 95.76% on SST-2; serving at 0.53 s median
  and 0.63 s p95.

## Fine-tuning on your own hardware

### Dettmers2023QLoRA

- **Cite as**: Tim Dettmers, Artidoro Pagnoni, Ari Holtzman, Luke Zettlemoyer (2023). QLoRA: Efficient
  Finetuning of Quantized LLMs. Extended NeurIPS submission.
- **Source**: arXiv 2305.14314v1, https://arxiv.org/abs/2305.14314v1
- **Status**: arXiv comments say "Extended NeurIPS submission"; acceptance not checked here.
- **Read**: 1 December 2026, abstract and section 1; re-checked by a second reader.
- **Bears on**: fine-tuning small models on a single machine.
- **Finding**: fine-tunes a 65B-parameter model on a single 48 GB GPU (abstract).

### Chakravorty2026StyleAdapters

- **Cite as**: Antorweep Chakravorty (2026). Small Is Enough: Per-User Style Rewriting of AI-Edited Text
  via LoRA Adapters. Preprint.
- **Source**: arXiv 2607.29238v2, https://arxiv.org/abs/2607.29238v2
- **Status**: preprint.
- **Read**: 1 December 2026, full text; figures re-checked by a second reader.
- **Bears on**: house-style drafting with a small fine-tuned model.
- **Finding**: Qwen2.5 adapters from 0.5B to 7B scored Q = 0.689–0.695 with overlapping confidence
  intervals. A single-user case study: 219 pairs from 73 paragraphs of one author's writing; does not
  establish generalisation across users.

### Kozachok2026Distillation

- **Cite as**: Andrey Kozachok, Anatoliy Bakaev, Aleksandr Kozachok, Shamil Magomedov, Artem Noev
  (2026). Context-Instrumental Data Distillation for Kubernetes Manifest Generation: Method and
  Experimental Evaluation. Preprint.
- **Source**: arXiv 2605.25835v1, https://arxiv.org/abs/2605.25835v1
- **Status**: preprint.
- **Read**: 1 December 2026, full text; one reader only.
- **Bears on**: building training data with a larger model.
- **Finding**: training examples written by a larger model and kept only when a validator passes
  them; pilot results reported at 1K and 2K examples.

## Redaction and leak testing

### Zhang2026RedactOrKeep

- **Cite as**: Haocheng Zhang, Zhuqian Zhou, Kirk Vanacore, Bakhtawar Ahtisham, René F. Kizilcec (2026).
  Redact or Keep? A Fully Local AI Cascade for Educational Dialogue De-Identification. Preprint.
- **Source**: arXiv 2606.18372v2, https://arxiv.org/abs/2606.18372v2
- **Status**: preprint.
- **Read**: 1 December 2026, full text; figures re-checked by a second reader.
- **Bears on**: redacting client details before training.
- **Finding**: rules and a name finder propose, a local model decides keep or redact. Macro F1 0.958
  against 0.767 for a same-family LLM-only baseline and 0.706 for a commercial API (abstract), on a
  single Apple M5 Max (section 5).

### Kapelinski2026Memorization

- **Cite as**: Cristhian Kapelinski, Diego Kreutz (2026). Decomposing Memorization Reduction in
  Privacy-Preserving Fine-Tuning of SLMs for CSIRTs. Accepted at the 36th Brazilian Conference on
  Intelligent Systems (BRACIS 2026).
- **Source**: arXiv 2606.28479v1, https://arxiv.org/abs/2606.28479v1
- **Status**: accepted for publication (arXiv comments).
- **Read**: 1 December 2026, full text; claim re-checked by a second reader.
- **Bears on**: leak tests on fine-tuned models.
- **Finding**: on 1B–3B models, controls matched on the number of optimiser updates reproduce 66–132%
  of the memorisation reduction credited to privacy-preserving fine-tuning (abstract).

### Schwarzschild2026MaskedCanaries

- **Cite as**: Avi Schwarzschild, Om Thakkar, Sahra Ghalebikesabi, Congzheng Song, Vinnie Monaco (2026).
  Unmasking the Secret Code: Using Canaries to Show How Masked Context Controls Memorization in SFT.
  Preprint.
- **Source**: arXiv 2610.20656v1, https://arxiv.org/abs/2610.20656v1
- **Status**: preprint.
- **Read**: 1 December 2026, full text; re-checked by a second reader, who corrected the first
  reading's direction.
- **Bears on**: where to plant canaries in a leak test.
- **Finding**: when the secret is visible in the input, training leaves exposure low (median under
  1.2 after 64 appearances, GPT-OSS-20B on Banking77). When it is masked and the model must produce it
  from context, exposure reaches the median ceiling of 13.29 by 16 appearances (Figure 9).

### Mitchell2026PrivacyAuditing

- **Cite as**: Nicole Mitchell, Galen Andrew, Arun Ganesh, Brendan McMahan, Peter Kairouz (2026).
  Advancing the State-of-the-Art in Empirical Privacy Auditing. Preprint.
- **Source**: arXiv 2606.10481v1, https://arxiv.org/abs/2606.10481v1
- **Status**: preprint.
- **Read**: 1 December 2026, full text; claim re-checked by a second reader.
- **Bears on**: generating canaries for the leak test.
- **Finding**: in the DP-SGD settings tested, only the paper's synthetic canaries indicated a
  concerning amount of leakage, empirical μ > 1.35 (appendix A.3).

### Carlini2018SecretSharer

- **Cite as**: Nicholas Carlini, Chang Liu, Úlfar Erlingsson, Jernej Kos, Dawn Song (2018). The Secret
  Sharer: Evaluating and Testing Unintended Memorization in Neural Networks. No venue stated on arXiv.
- **Source**: arXiv 1802.08232v3, https://arxiv.org/abs/1802.08232v3
- **Status**: no venue stated on arXiv; venue not checked here.
- **Read**: 1 December 2026, full text; one reader only.
- **Bears on**: the leak test's score.
- **Finding**: defines exposure, the standard measure of how memorised a planted canary is.

## Drafting findings and fix advice

### Yan2023StyleAware

- **Cite as**: Benjamin Yan, Ruochen Liu, David E. Kuo, Subathra Adithan, Eduardo Pontes Reis, Stephen
  Kwak, Vasantha Kumar Venugopal, Chloe P. O'Connell, Agustina Saenz, Pranav Rajpurkar, Michael Moor
  (2023). Style-Aware Radiology Report Generation with RadGraph and Few-Shot Prompting. Findings of
  EMNLP 2023.
- **Source**: arXiv 2310.17811v2, https://arxiv.org/abs/2310.17811v2
- **Status**: peer reviewed (Findings of EMNLP 2023, per arXiv comments).
- **Read**: 1 December 2026, full text; figures re-checked by a second reader.
- **Bears on**: AI drafting in the auditor's house style, and how to judge it.
- **Finding**: content extracted as a structured graph, then written in a radiologist's style from a
  few of their reports. Three physicians picking the AI report from 23 sets of four were right 5, 5
  and 4 times, below the 25% chance rate.

### Huang2026A11YRepair

- **Cite as**: Kai Huang, Ling Zhu, Jian Zhang, Xiaofei Xie, Chunyang Chen (2026). A11YRepair: Bridging
  Web Accessibility Barriers via Knowledge-Enhanced Divide-and-Conquer Repair. ASE 2026.
- **Source**: arXiv 2606.21926v1, https://arxiv.org/abs/2606.21926v1
- **Status**: accepted at ASE 2026 (arXiv comments).
- **Read**: 1 December 2026, full text; figures re-checked by a second reader.
- **Bears on**: evaluating AI fix advice.
- **Finding**: resolve rate 87.49% by checker and 88.61% by manual audit; the manual audit also found
  6 silent regressions the checker missed (Table 8).

### Oyelayo2026RepairStudy

- **Cite as**: Oluwatoyosi Oyelayo, Ghada Abushaqra, Parham Asadi, Durjoy Dey, Diego Elias Costa (2026).
  LLM Based Web Accessibility Repair: An Empirical Study of Detection, Remediation, and Cost. Preprint.
- **Source**: arXiv 2605.27716v1, https://arxiv.org/abs/2605.27716v1
- **Status**: preprint.
- **Read**: 1 December 2026, full text; claim re-checked by a second reader.
- **Bears on**: evaluating AI fix advice.
- **Finding**: fewer than 26% of cases fully resolved and about 30% of patches introduce structural
  changes (abstract). Ground truth is 331 violating and 331 corrected pages; axe-core counts the
  violations left after repair.

### Fathallah2025AccessGuru

- **Cite as**: Nadeen Fathallah, Daniel Hernández, Steffen Staab (2025). AccessGuru: Leveraging LLMs to
  Detect and Correct Web Accessibility Violations in HTML Code.
- **Source**: arXiv 2507.19549v1, https://arxiv.org/abs/2507.19549v1
- **Status**: the full text's header says accepted at ASSETS '25; no venue on the arXiv page; not
  confirmed here.
- **Read**: 1 December 2026, full text; one reader only.
- **Bears on**: fix advice by kind of fault.
- **Finding**: sorts violations into syntactic, semantic and layout, each with its own prompt.

### FernandezNavarro2026Angular

- **Cite as**: Carla Fernández-Navarro, Francisco Chicano (2026). Automated LLM-Based Accessibility
  Remediation: From Conventional Websites to Angular Single-Page Applications. Preprint.
- **Source**: arXiv 2602.17887v1, https://arxiv.org/abs/2602.17887v1
- **Status**: preprint.
- **Read**: 1 December 2026, full text; one reader only.
- **Bears on**: checking code fixes.
- **Finding**: model fixes on static sites and Angular projects, with each Angular project still
  building after the fixes; axe-core both detects and verifies.

## The audit workflow

### Gu2025AuditCopilot

- **Cite as**: Ming Gu, Ziwei Wang, Sicen Lai, Zirui Gao, Sheng Zhou, Jiajun Bu (2025). Towards Scalable
  Web Accessibility Audit with MLLMs as Copilots. AAAI 2026 AISI.
- **Source**: arXiv 2511.03471v1, https://arxiv.org/abs/2511.03471v1
- **Status**: accepted at AAAI 2026 AISI (arXiv comments).
- **Read**: 1 December 2026, full text; one reader only.
- **Bears on**: WCAG-EM alignment, page sampling.
- **Finding**: maps WCAG-EM onto graph-based page sampling (GRASP) and a multimodal copilot (MaC);
  benchmark results only, no study with auditors.

### Aljedaani2026Review

- **Cite as**: Wajdi Aljedaani, Rubel Hassan Mollik (2026). Large Language Models for Web Accessibility:
  A Systematic Literature Review. W4A 2026.
- **Source**: arXiv 2605.13873v1, https://arxiv.org/abs/2605.13873v1; DOI 10.1145/3800424.3800452
  (as recorded in the scanner review).
- **Status**: accepted at W4A 2026 (arXiv comments). Scanner review id `P001`.
- **Read**: 1 December 2026, abstract only.
- **Bears on**: finding further sources.
- **Finding**: a systematic review of language models for web accessibility; reports no measured
  result of its own.

## Software, models and test data

Outside work that Auditpad's research runs on rather than reads: test sets, model weights and the
programs that serve them. Each entry records the exact version used and its licence, checked at the
source, so a result built on it can say what produced it.

Entry fields are as above, with **Licence** in place of **Status** and **Use** in place of
**Finding**.

### W3C2026ACTTestCases

- **Cite as**: W3C Web Accessibility Initiative and the ACT Rules Community Group (2026). WCAG ACT
  Rules test cases (`testcases.json`). W3C.
- **Source**: https://www.w3.org/WAI/content-assets/wcag-act-rules/testcases.json, built from
  https://github.com/w3c/wcag-act-rules. The copy fetched on 1 December 2026 had sha256
  `49051da603afa6d28b94ef3e758146dafcbe72bade7202a24636bab3ea4c0036`.
- **Licence**: under the W3C Document License (the repository's `LICENSE.md`). Fetched at run time
  and never copied into this repository.
- **Read**: 1 December 2026.
- **Bears on**: the decision-models oracle (`research/decision-models/`).
- **Use**: the passed and failed examples of six text-only judgement rules (5effbb, aizyf1,
  b49b2e, c4a8a4, cc0f0a, 36b590), 61 items. Written to illustrate each rule, not drawn from real
  sites.

### Jebadiah2026Models

- **Cite as**: frontier-infra (2026). Jebadiah 4B v2 and Jebadiah 9B v2.1, typed decision models
  fine-tuned from Qwen3.5. GGUF releases on Hugging Face.
- **Source**: https://huggingface.co/frontier-infra/jebadiah-4b-v2-GGUF (file
  `jebadiah-4b-v2-Q8_0.gguf`) and https://huggingface.co/frontier-infra/jebadiah-9b-v2-1-GGUF
  (file `jebadiah-9b-v2-1-Q8_0.gguf`), downloaded 1 December 2026.
- **Licence**: under the Apache License, Version 2.0 (each model card).
- **Read**: 1 December 2026, model cards.
- **Bears on**: decision models for bounded judgements.
- **Use**: the decision models under test. One forward pass returns a probability for each
  allowed answer, read from the answer tokens; no text is generated.

### JebadiahDecide2026

- **Cite as**: Jason Brashear (2026). jebadiah-decide 0.3.0. Python package.
- **Source**: PyPI, `pip install jebadiah-decide==0.3.0`.
- **Licence**: under the Apache License, Version 2.0 (package metadata).
- **Read**: 1 December 2026.
- **Bears on**: decision models.
- **Use**: `jeb serve`, which puts a `/v1/systemone` endpoint in front of a llama.cpp server and
  applies each model's fitted temperatures.

### Qwen2026Qwen35

- **Cite as**: Qwen Team, Alibaba Cloud (2026). Qwen3.5-4B. Model release on Hugging Face.
- **Source**: https://huggingface.co/Qwen/Qwen3.5-4B; the Q8_0 GGUF used came from
  https://huggingface.co/ggml-org/Qwen3.5-4B-GGUF, downloaded 1 December 2026.
- **Licence**: under the Apache License, Version 2.0 (each model card).
- **Read**: 1 December 2026, model cards.
- **Bears on**: decision models; the general peer for Jebadiah 4B, which is fine-tuned from it.
- **Use**: asked as Auditpad's Scanner asks a chat model today, under a strict JSON schema.

### LlamaCpp2026

- **Cite as**: The ggml authors (2026). llama.cpp, commit `8f24c22` (1 December 2026). Software.
- **Source**: https://github.com/ggml-org/llama.cpp, built from source on 1 December 2026.
- **Licence**: released under the MIT License (the repository's `LICENSE`).
- **Read**: 1 December 2026.
- **Bears on**: running small models locally on CPU or GPU.
- **Use**: `llama-server`, which serves every model in the decision-models benchmark.

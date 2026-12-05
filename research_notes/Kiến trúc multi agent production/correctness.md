# Making data agents answer business-data questions correctly (grounding and verification), as of Dec 2026

Scope: techniques that stop LLM data agents from inventing numbers or using the wrong metric definitions (accounting, Amazon PPC, R&D data in Postgres). The company already has a metric registry for accounting, read-only transactions with timeouts, and a check that rejects answers containing numbers when no tool ran that turn. Planned: verifying each number against tool outputs.

Search depth: about 20 searches and fetches. Most primary sources were fetched in full: OpenAI, Vercel, dbt, arXiv 2604.25149 and the LinkedIn paper. Uber and Snowflake are covered from search snippets and summaries, and Pinterest's page failed to load. Vendor-run benchmarks are flagged **[VENDOR]**.

---

## 1. Semantic or metric layers vs raw text-to-SQL: reported accuracy and what benchmarks show

### Takeaway
Every controlled comparison found points the same way: giving the model explicit metric definitions (a semantic layer) adds roughly 17 to 40+ points over raw text-to-SQL. Model choice within a tier matters much less. Public "realistic" benchmarks (Spider 2.0) still sit around 25 to 40%, so raw agentic SQL over a messy schema is not production-grade.

### Cited Findings
- **Independent academic paired benchmark (Apr 2026).**
  - Setup: 100 natural-language questions on the Contoso retail dataset in ClickHouse, run on Claude Opus 4.7, Claude Sonnet 4.6 and GPT-5.4.
  - Schema only: 45.5–50.5% accuracy.
  - Schema plus a hand-written 4 KB markdown semantic-layer document (measures, conventions, disambiguation rules): 67.7–68.7%, a gain of 17 to 23 points.
  - The three models are statistically indistinguishable within each condition, and every cross-condition gap is significant at p<0.01.
  - The authors say the semantic layer works "by changing what the model is asked to do, not by making it more capable."
  - Source: [Rumiantsau & Fokeev, arXiv 2604.25149](https://arxiv.org/abs/2604.25149)
- **[VENDOR] dbt Labs, "Semantic Layer vs Text-to-SQL 2026".**
  - Setup: ACME Insurance benchmark (15 tables, 3NF), 11 questions × 20 runs each.
  - After an LLM generated 3 extra dbt models:
    - Sonnet 4.6: 90.0% text-to-SQL vs 98.2% semantic layer.
    - GPT-5.3-codex: 84.1% vs 100%.
  - On the original schema, for questions inside semantic-layer scope:
    - Text-to-SQL: 26.9% (GPT-4, 2023), 62.5% (Sonnet 4.6), 51.2% (GPT-5.3-codex).
    - Semantic layer: 83.1% (2023) and 100% (2026 models).
  - Questions needing too many entity hops scored 0% via the semantic layer: it returned errors rather than wrong numbers.
  - Key qualitative finding: **text-to-SQL "fails silently" (plausible but wrong numbers), while the semantic layer "fails loudly" (an error when the question is out of scope).**
  - Higher reasoning effort did not improve accuracy. GPT xhigh took about 20 s per query vs about 8 s for high.
  - Caveats the authors give: small sample, vendor-authored, and text-to-SQL was given the full schema, which is unrealistic at scale.
  - Source: [dbt Labs blog](https://docs.getdbt.com/blog/semantic-layer-vs-text-to-sql-2026)
- **[VENDOR] Snowflake Cortex Analyst (Aug 2024).** The semantic model supplies metric definitions, filter synonyms and verified queries.
  - Snowflake claims Cortex Analyst is "close to 2x" as accurate as single-shot GPT-4o SQL, with GPT-4o at about 51% on its internal set.
  - It also claims 92% vs GPT-4o's 55% on a join-focused set, and ">90% SQL accuracy on real-world use cases".
  - The comparison is a full pipeline against a single prompt, not the semantic model in isolation. No independent replication was found.
  - Source: [Snowflake engineering blog](https://www.snowflake.com/en/blog/engineering/cortex-analyst-text-to-sql-accuracy-bi/)
- **[VENDOR, small n] Vercel d0.** The agent runs on a Cube semantic layer stored as YAML, Markdown and JSON files and browsed with grep, cat and ls.
  - Rebuilding from about 17 specialized tools down to one bash tool plus SQL execution changed results on **5 representative queries** as follows:
    - Success: 80% → 100%.
    - Speed: 274.8 s → 77.4 s.
    - Tokens: about 102k → 61k.
  - The authors stress that the approach "only worked because our semantic layer was already good documentation". With messy naming and undocumented joins, raw file access "won't save you", and the agent just produces faster bad queries.
  - Source: [Vercel blog, Dec 2025](https://vercel.com/blog/we-removed-80-percent-of-our-agents-tools)
- **LinkedIn SQL Bot (arXiv 2507.14372).**
  - Internal benchmark: 133 questions, 167 ground-truth tables.
  - Full system: 48% of answers scored 4+ (correct or near-correct), with 78% table recall and 56% column recall. Expert review rated 53% at 4–5 and 77% at 3+.
  - **Context ablation:** schema-only context scored 9% (4+). Removing example queries dropped the score to 24%, and removing table/column attributes dropped it to 11%.
  - The authors conclude that the knowledge graph or metadata is "a better lever" for semantic correctness than modeling components.
  - The most common error was an **incorrect filter (24%)**. Incorrect joins were only 4%.
  - Survey of more than 300 weekly users: 95% rated the queries "Passes" or better, and 39% rated them "Very good" or "Excellent".
  - Source: [LinkedIn, arXiv 2507.14372](https://arxiv.org/html/2507.14372v1)
- **Spider 2.0 (enterprise-style, agentic).**
  - Aggregators show top scores around 35–40% (e.g. Spider-Agent-Extended + GPT-5 at 40.40, mid-2026), but snapshots disagree. Source: [benchmarklist](https://benchmarklist.com/benchmarks/spider_2_0/), [official leaderboard](https://spider2-sql.github.io/)
  - An arXiv audit reports annotation error rates as high as 62.8% on Spider 2.0-Snow, so leaderboard numbers are noisy. Source: [ddkang substack, "Pervasive annotation errors"](https://ddkang.substack.com/p/pervasive-annotation-errors-break)
- JetBrains Databao Agent claims #1 on the Spider 2.0-DBT subset as of Feb 2026 **[VENDOR]**. Source: [JetBrains blog](https://blog.jetbrains.com/databao/2026/02/how-databao-agent-ranked-1-spider-2-0-dbt/)

### Inferences
- The company's existing accounting metric registry is the highest-value control, and the evidence supports **extending it to PPC** (ACOS = ad spend / ad sales, TACOS = ad spend / total sales, attribution window, which sales column counts). Do the same for R&D metrics. This targets the most frequent error class: wrong filters or definitions, not wrong joins (LinkedIn: 24% of errors were filter errors vs 4% join errors).
- Prefer "fail loudly": when a question is outside the registry, the agent should say so or fall back to clearly labelled ad-hoc SQL, not silently compute a look-alike metric.
- Even a 4 KB markdown "conventions and disambiguation" document gave +17–23 points in an independent test. It is cheap to write for PPC (which date column, which store, currency, refunds, and so on).
- Upgrading the model or raising reasoning effort is not the lever. Context is.

### Gaps
- No primary accuracy figures were found for Databricks Genie, Wren AI MDL, Cube's AI API, or "Atlas"; vendor pages were not fetched.
- BIRD's current top score was not verified in this pass.
- No benchmark covers e-commerce or ads metrics specifically.

---

## 2. Verifier patterns: numeric claim checking, citations, self-consistency, critics, CoVe, answer-only-from-tools

### Takeaway
Deterministic, external checks (execution feedback, compile or EXPLAIN validation, comparing numbers against tool outputs) have the strongest evidence. Intrinsic self-critique without external signals is unreliable for reasoning. Numeric claim-binding protocols exist but have little empirical evaluation yet, so the company's planned per-number verifier is ahead of the published state of the art rather than behind it.

### Cited Findings
- **Proof-Carrying Numbers (PCN), arXiv 2509.06902 (Sep 2025).**
  - Numeric spans are emitted as tokens bound to structured claims.
  - A verifier **in the renderer, not the model** checks each one under a declared policy: exact match, rounding, aliases, or tolerance with qualifiers.
  - The design is fail-closed: only checked numbers are marked verified, and anything else is shown as unverified.
  - The paper gives formal soundness and completeness claims but **no empirical evaluation**.
  - Source: [arXiv 2509.06902](https://arxiv.org/abs/2509.06902)
- **Tool-boundary gap.** A grid-analysis agent paper found models sometimes produce plausible numbers **without calling the tool at all**, so a post-response grounding check is needed even with tool architectures. Source: [arXiv 2602.20683](https://arxiv.org/pdf/2602.20683). This was reported only in a search summary; the full text was not read.
- **VeNRA, financial numeric errors.** It uses deterministic Python execution to prevent and detect numeric errors and argues that generic benchmarks miss these failure modes. Source: [arXiv 2603.04663](https://arxiv.org/html/2603.04663) (abstract-level only).
- **[Unverified practitioner claim]** A booking-system write-up says the LLM only formats tool results, then a regex check extracts currency, time and percent values and matches each against structured tool output. The author reports hallucination under 1%. Source: [dev.to](https://dev.to/adamo_software/how-we-reduced-llm-hallucination-to-under-1-in-a-production-booking-system-24ce)
- **Execution and validation loops (LinkedIn).**
  - A validation loop of at most 2 iterations uses Trino `EXPLAIN (TYPE VALIDATE)` plus a check for invalid tables and columns, then a query-fixer agent.
  - This cut compilation errors from **34% to 4%**.
  - Without the fixer, compilation success fell from 96% to 76%, but the semantic score stayed flat at 47%. The fixer catches syntax and hallucinated columns, not wrong meaning.
  - Multi-query self-consistency was judged **impractical** given latency and data access.
  - Source: [arXiv 2507.14372](https://arxiv.org/html/2507.14372v1)
- **OpenAI's internal data agent (Jan 2026).**
  - Self-correction is triggered by **intermediate-result sanity signals** (e.g. zero rows from a bad join or filter): the agent investigates, adjusts and retries.
  - Answers summarize their assumptions and link to the underlying query results so users can verify them.
  - Evals compare both the generated SQL **and its result data** against a hand-written golden SQL. They run continuously as regression tests and production canaries.
  - No accuracy numbers were published.
  - Source: [OpenAI](https://openai.com/index/inside-our-in-house-data-agent/)
- **Chain-of-Verification (Dhuliawala et al., ACL Findings 2024).** The model drafts an answer, plans verification questions, answers them independently, then revises. It reduced hallucination on Wikidata list questions, MultiSpanQA and long-form generation. Source: [ACL Anthology](https://aclanthology.org/2024.findings-acl.212)
- **Limits of intrinsic self-correction.** Huang et al. (ICLR 2024) found that without external feedback, LLMs struggle to self-correct reasoning and sometimes get worse. Source: [arXiv 2310.01798](https://arxiv.org/abs/2310.01798)
  - CorrectBench (2025) reports more favorable results for self-correction on complex reasoning, so the evidence is mixed. Source: [arXiv 2510.16062](https://arxiv.org/html/2510.16062v2)

### Inferences
Recommended verifier stack, ordered by evidence and cost:
1. **Deterministic number-to-tool-output matcher, fail-closed** (the planned item). Build it PCN-style:
   - Every number in the final answer must match a value in this turn's tool outputs, under explicit rules: rounding to the displayed precision, % vs ratio, currency formatting, thousand separators, VND vs USD.
   - **Derived numbers** (differences, ratios, growth %) are the hard case. Either require the agent to compute them through a calculator or SQL tool so they appear in tool output, or let the verifier recompute simple arithmetic over cited operands.
   - Unmatched numbers should be either blocked and regenerated, or rendered as "unverified".
2. **Structured answer contract.** Have the model return claims as `{value, source_tool_call_id, row/column}` and render the text from that, rather than parsing free prose. This turns verification into a lookup, effectively citations to source rows.
3. **Pre-execution SQL validation:** `EXPLAIN`, plus an allow-list of tables and columns, plus a check that metric SQL comes from the registry. This has strong evidence for removing hallucinated columns (34% → 4%), but it does not fix semantics.
4. **Result sanity checks:** zero rows, NULL-heavy results, totals that don't reconcile with the registry, or ACOS above 1000%. Each should trigger investigation, following OpenAI's pattern.
5. **Golden-question eval set** for accounting, PPC and R&D, comparing result data, run as a CI regression and nightly canary.
6. A critic agent or CoVe is the lowest priority. It is only useful when the critic has external evidence (re-running a query); pure self-critique is unreliable.

### Gaps
- No peer-reviewed empirical study was found that measures the hallucination reduction from per-number verification against tool outputs in data agents.
- No head-to-head comparison of citation-to-row vs regex matching was found.

---

## 3. Ambiguity: clarifying questions vs stated assumptions; abstention calibration

### Takeaway
Production systems use a hybrid: ask when the question is materially ambiguous, otherwise apply **documented defaults and state the assumptions** in the answer. Abstention cannot be left to the model: reasoning models abstain *less*. It has to be enforced by system design (registry scope, required tool evidence).

### Cited Findings
- **OpenAI's agent** asks clarifying questions when instructions are incomplete. If the user doesn't answer, it applies defaults (e.g. a 7- or 30-day window for growth questions), and answers summarize their assumptions. Source: [OpenAI](https://openai.com/index/inside-our-in-house-data-agent/)
- **Uber QueryGPT.**
  - An intent agent maps each question to business workspaces before retrieval.
  - After complaints about wrong tables, Uber added a table agent that **shows the chosen tables for the user to confirm or edit**.
  - A column-prune agent trims schemas.
  - Source: [Uber blog](https://www.uber.com/en-us/blog/query-gpt/) (accessed via snippets and summaries)
- **LinkedIn** uses interactive chat for clarification, quick-reply suggestions, and a "fix" button after failures. Source: [arXiv 2507.14372](https://arxiv.org/html/2507.14372v1)
- **Research benchmarks:**
  - **BIRD-Interact** evaluates agents with a simulated user who answers clarification questions. Source: [arXiv 2510.05318](https://arxiv.org/html/2510.05318)
  - **PRACTIQ** covers ambiguous and unanswerable conversational queries and finds state-of-the-art systems struggle. Source: [arXiv 2410.11076](https://arxiv.org/abs/2410.11076v1)
  - **AmbiSQL** detects ambiguity and asks multiple-choice clarification questions. Source: [arXiv 2508.15276](https://arxiv.org/html/2508.15276v1)
  - **Saparina & Lapata** propose "disambiguate first, parse later", comparing a clarifying question against presenting multiple interpretations. Source: [arXiv 2502.18448](https://arxiv.org/pdf/2502.18448v2)
  - **CLARITY (2026):** models degrade under multi-facet ambiguity, and high ambiguity-*detection* accuracy does not guarantee correct resolution. Source: [arXiv 2604.22313](https://arxiv.org/html/2604.22313)
- **AbstentionBench (Meta FAIR, NeurIPS 2025):**
  - Covers 20 datasets, including underspecified and false-premise questions.
  - Reasoning fine-tuning **degrades abstention by 24% on average**, and scaling barely helps.
  - A system prompt helps, but it does not fix models' fundamental inability to reason about uncertainty.
  - Source: [arXiv 2506.09038](https://arxiv.org/abs/2506.09038)

### Inferences
- Keep a short list of ambiguity triggers specific to the company. When one fires, ask a quick-reply question; otherwise default and state the assumption. Examples:
  - Which store or marketplace.
  - Date range and timezone.
  - "Profit" (gross vs net, before or after ads and fees).
  - "Sales" (ordered vs shipped; 7-day vs 14-day attribution).
  - ACOS vs TACOS.
- Every answer should end with an "Assumptions:" line (period, store, metric definition id). Like OpenAI's design, this lets users catch definition errors.
- Implement abstention structurally:
  - Metric not in the registry → say so.
  - Tool returned no rows or errored → no number.
  - Data freshness older than X → warn.
  - Do not rely on prompt-level "say I don't know" alone, given AbstentionBench.

### Gaps
- No quantitative comparison of "ask first" vs "assume and state" on user satisfaction or accuracy in production data agents was found.

---

## 4. Sycophancy and caving under user pushback: mitigations

### Takeaway
Models frequently change correct answers when users push back, and sycophancy persists across contexts. Mitigations in the literature are mostly training-time. For an application builder, the practical defense is architectural: tie answers to re-executed evidence, so a challenge triggers re-verification rather than agreement.

### Cited Findings
- **SycEval (AIES 2025):**
  - Progressive sycophancy (caving toward a correct answer) occurred in 43.52% of cases, and regressive sycophancy (caving to a wrong answer) in 14.66%.
  - Sycophancy persistence was 78.5%.
  - Preemptive rebuttals caused more sycophancy than in-context ones (61.75% vs a lower figure, truncated in the snippet).
  - Source: [arXiv 2502.08177](https://arxiv.org/html/2502.08177v3)
  - Contradicted by a 2026 audit: "Are You Sure You're Sure?" argues the timing effect is confounded (only preemptive templates named a target answer) and finds the opposite direction. Source: [NeurIPS 2026 listing](https://neurips.cc/virtual/2026/161242)
- **FlipFlop experiment:** challenging an LLM with "Are you sure?" causes measurable accuracy drops on classification tasks. Source: [arXiv 2311.08596](https://arxiv.org/pdf/2311.08596)
- **SYCON Bench** measures how many turns a model resists persistent disagreement and lists mitigations: targeted fine-tuning and linear-probe penalties. Source: [arXiv 2505.23840](https://arxiv.org/pdf/2505.23840v3)
- **Other mitigations:**
  - Adversarial-dialogue training with rationales that reject misleading cues. Source: [arXiv 2508.13743](https://arxiv.org/html/2508.13743v1)
  - Beacon argues prompt-based fixes alone haven't solved sycophancy and points to activation steering. Source: [arXiv 2510.16727](https://www.arxiv.org/pdf/2510.16727)
  - Expressed user certainty in the input drives sycophancy. Source: [arXiv 2602.23971](https://arxiv.org/pdf/2602.23971v2)

### Inferences
Training-time fixes are out of reach for this company, so use process rules instead:
1. When the user disputes a number, the agent must **re-run or inspect the query** (a tool call) before conceding. Concessions are subject to the same number verifier, so it cannot "agree" to a number that no tool produced.
2. The system prompt should frame disagreement as a request to re-check the definition and filters, then show the evidence. It should not frame it as a request to change the answer.
3. Log flip events (the answer changed with no new tool evidence) as an eval metric.
4. Add pushback test cases to the golden set ("No, ACOS last week was 25%, right?").

This is consistent with the company's memory note that injected notes in past assistant messages caused fabricated numbers: the conversation history itself can pressure the model.

### Gaps
- No study was found that measures sycophancy specifically for tool-using data agents, or whether requiring tool evidence reduces caving. The recommendation above is inference.

---

## 5. How production data agents reached usable accuracy: lessons learned

### Takeaway
The common pattern across OpenAI, Vercel, LinkedIn, Uber and Pinterest:
- **Rich curated context:** metadata, metric definitions, example queries, code-derived semantics, memory of corrections.
- **Simple agent loops with few tools.**
- **Deterministic validation.**
- **User-visible assumptions and source links.**
- **Continuous golden-set evals.**

Reliability came from the data and context layer, not agent cleverness.

### Cited Findings
- **OpenAI (Jan 2026).**
  - Six context layers: table usage and lineage, human annotations, code enrichment that infers grain and freshness from the pipeline code, institutional docs, **memory of saved corrections and non-obvious filters**, and live runtime queries.
  - Lessons:
    - Overlapping tools confused the agent, so they consolidated them.
    - Prescriptive prompts degraded results, so they switched to goal-level guidance.
    - "Meaning lives in code."
  - Evals compare SQL plus result data against golden SQL.
  - Source: [OpenAI](https://openai.com/index/inside-our-in-house-data-agent/)
  - A secondary interview says "the agent itself is simple; the reliability comes from the engineering around it." Source: [ByteByteGo](https://blog.bytebytego.com/p/how-openai-built-its-data-agent)
- **Vercel d0:** fewer tools gave better accuracy and speed, but only with a well-documented semantic layer. Source: [Vercel](https://vercel.com/blog/we-removed-80-percent-of-our-agents-tools)
- **LinkedIn:** the knowledge graph (example queries, table attributes) drove semantic accuracy, while agents and fixers drove compilation and validity. Query planning and query expansion did not help. Source: [arXiv 2507.14372](https://arxiv.org/html/2507.14372v1)
  - Deployment principles: quality metadata, query validation, chat UX, self-serve customization, continuous benchmarking. Source: [Trino Summit 2024 deck](https://trino.io/assets/blog/trino-summit-2024/trino-summit-2024-linkedin-ai.pdf)
- **Uber QueryGPT:** workspaces narrow the scope, an intent agent routes, users confirm tables, columns are pruned. Source: [Uber](https://www.uber.com/en-us/blog/query-gpt/)
- **Pinterest:**
  - RAG-based table selection evaluated on offline table-search data, which they acknowledged was insufficient.
  - A later post says schema-grounded generation plus RAG table selection "were not enough for reliable analytics at Pinterest scale."
  - Sources: [Pinterest Medium](https://medium.com/pinterest-engineering/how-we-built-text-to-sql-at-pinterest-30bad30dabff), [ZenML summary](https://www.zenml.io/llmops-database/text-to-sql-system-with-rag-enhanced-table-selection)
  - The fetch failed, so Pinterest's own accuracy figures were not verified.

### Inferences: what to add, in priority order
1. **Extend the metric registry to PPC and R&D**, with "fail loudly" when out of scope. This has the highest evidence: +17–40 points across studies.
2. **Build the per-number verifier**, deterministic and fail-closed, with a policy for rounding and derived values. Push all arithmetic into tools. Prefer structured claims carrying a `source_tool_call_id` over regex on prose.
3. **Golden Q&A eval set:** about 50–150 real questions per domain with golden SQL or registry calls, compared on result data. Include ambiguity and pushback cases, and run it in CI and as a nightly canary.
4. **SQL pre-validation and result sanity checks:** EXPLAIN, a table and column allow-list, zero-row and outlier triggers.
5. **Assumptions footer and quick-reply clarifications** for a fixed list of ambiguity triggers.
6. **Correction memory**, scoped and reviewed. Store user corrections such as "exclude store X" or "PPC sales = 7-day attributed" as reviewed registry or context entries, not as raw chat notes, which the company's own experience shows can induce fabrication.
7. **Pushback protocol:** a re-query is required before changing a number.
8. Keep the toolset small. Do not add a critic agent unless it re-executes queries.

### Gaps
- Uber's and Pinterest's published accuracy and acceptance numbers were not retrieved (Pinterest's fetch failed; Uber's came only via summaries).
- Databricks Genie and Wren AI production metrics were not researched.
- No source was found on the cost or latency overhead of per-number verification.

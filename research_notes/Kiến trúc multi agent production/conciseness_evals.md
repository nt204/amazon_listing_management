# Concise-but-sufficient answers, evals, and safe self-improvement for production LLM agents (as of Dec 2026)

Context: small Amazon-seller company; Claude orchestrator + Accounting / PPC / R&D agents answering managers on Lark/Telegram; every run logged in Postgres (question, tools, model, tokens, thumbs up/down). Past problems: long-winded answers, caving to pushback.

## A1. How do production systems keep answers concise but sufficient (output contracts, length budgets, verbosity controls, answer-first)?

### Takeaway
On Claude, length is a prompt problem, not a parameter problem: Anthropic says the effort setting controls thinking, not visible length, and that the newest Opus 5 writes longer answers by default. Use a short, explicit brevity instruction, repeat it near the end of long system prompts, add an answer-first rule, and back it with code-graded length checks per question type. OpenAI has a real `verbosity` API parameter (low/medium/high). Claude has no equivalent.

### Cited Findings
- Claude Opus 5 "default user-facing responses run longer than prior Opus models'". The effort parameter "controls how much the model thinks rather than how much it says: lowering effort can reduce thinking volume without reliably shortening the visible response. To control response length, prompt for it explicitly." — [Anthropic, Prompting Claude Opus 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)
- Recommended brevity wording for user-facing multi-turn products: "Keep responses focused, brief, and concise. Keep disclaimers and caveats short, and spend most of the response on the main answer. When asked to explain something, give a high-level summary unless an in-depth explanation is specifically requested." In long system prompts, also add a short reminder near the end (`<tone_preference>Keep outputs reasonably concise.</tone_preference>`). — [Anthropic, Prompting Claude Opus 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)
- Answer-first pattern from Anthropic: "When you finish, lead with the outcome: your first sentence should answer 'what happened' or 'what did you find,' with supporting detail after it for readers who want it." Also: "Positive examples of the communication style you want tend to be more effective than instructions about what not to do." — [Anthropic, Prompting Claude Opus 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)
- Anthropic warns against unrequested self-correction narration: "Only correct an earlier statement when the error would change the user's code, conclusions, or decisions. State corrections plainly and briefly…". It also says to remove "double-check your answer" style instructions, because they add cost without improving results. — [Anthropic, Prompting Claude Opus 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)
- For written documents: "Match the length of written documents to what the task needs: cover the substance, but do not pad with filler sections, redundant summaries, or boilerplate." — [Anthropic, Prompting Claude Opus 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)
- General Claude guidance: "Tell Claude what to do instead of what not to do", for example ask for prose paragraphs rather than banning markdown. — [Anthropic, Claude prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices)
- OpenAI GPT-5+ has a `verbosity` parameter (`text={"verbosity": "low|medium|high"}` in the Responses API). OpenAI describes low as suited to terse interfaces and high to audits, teaching or handoffs; the default is medium. — [OpenAI Cookbook, GPT-5 new params](https://developers.openai.com/cookbook/examples/gpt-5/gpt-5_new_params_and_tools); [OpenAI, Introducing GPT-5 for developers](https://openai.com/index/introducing-gpt-5-for-developers). A user-reported (unconfirmed) forum issue says low verbosity had no effect with reasoning=none on GPT-5.1 — [OpenAI community](https://community.openai.com/t/verbosity-not-working-with-reasoning-none-gpt-5-1-api/1366217)
- **Pushback and caving (sycophancy):** research now measures this explicitly in multi-turn settings. SYCON Bench (500 five-turn prompts) measures "Turn of Flip", meaning how quickly a model conforms, and how often it shifts stance under sustained pressure — [Hong et al., arXiv 2505.23840](https://arxiv.org/abs/2505.23840). Truth Decay uses "Are you sure?" follow-ups to quantify multi-turn sycophancy — [arXiv 2503.11656](https://arxiv.org/html/2503.11656v1). SycoBench-600 tests three pressure types: doubt, authority and wrong suggestion — [ACL Findings 2026](https://aclanthology.org/2026.findings-acl.1759.pdf).

### Inferences
- **Output contracts by question type** (not found as a named vendor practice; this is my synthesis of the guidance above). For each intent, define a template with a hard budget, for example:
  - *Số liệu/KPI lookup*: 1 line with the answer, number and period, then at most 3 bullets of drivers, then the data source. Budget about 80 words.
  - *"Why did X change?"*: verdict sentence, top 2–3 causes with numbers, one suggested action. Budget about 150 words.
  - *Recommendation/decision*: recommendation, the single main reason, risk, and what would change the call.
  - *Ambiguous question*: one clarifying question rather than a long hedge.

  Put the templates as positive examples in the system prompt; examples work better than prohibitions, per Anthropic.
- Enforce budgets in code, not only in the prompt. Log `output_tokens` per intent (already logged) and flag answers above the budget's p90 for review. This is a cheap code-graded check.
- **Anti-caving rule for the prompt.** When a manager disputes a number, re-check with a tool. If the data still supports the answer, restate it with evidence. Change the answer only on new evidence or a found error, and say which. Build a small pushback eval from real logged cases, measuring flip rate on correct answers (SYCON-style "turn of flip").
- Chat platforms (Lark/Telegram) favour short messages; long detail can go in a "Chi tiết" follow-up or a linked doc.

### Gaps
- No published controlled study found on Claude-specific length budgets (for example, "≤N words" compliance rates). Validate on their own eval set.
- Not verified directly: Sharma et al. 2023 "Towards Understanding Sycophancy" (origin of the "Are you sure?" probe). It was only cited secondhand.
- No Anthropic doc found that gives an explicit anti-sycophancy system-prompt template. The rule in the Inferences is a recommendation.

## A2. How should an orchestrator synthesize multiple subagent results briefly?

### Takeaway
Anthropic's production research system has subagents act as "intelligent filters" that return condensed results in a specified output format, and has bulky artifacts passed by reference rather than through the lead agent. Brevity is therefore designed into the subagent contract, not only the final prompt. Multi-agent runs are costly (about 15× chat tokens), so delegate only when needed.

### Cited Findings
- Subagents work in parallel in their own context windows and filter results before returning them, acting as "intelligent filters". Each subagent needs "an objective, an output format, tool and source guidance, and clear task boundaries." — [Anthropic, How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- To avoid the "game of telephone", subagents store outputs in external systems and pass lightweight references back to the coordinator. — [Anthropic, multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- Agents use about 4× the tokens of chat, and multi-agent systems about 15×. — [Anthropic, multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- Opus 5 "delegates to subagents more readily than prior models". Anthropic recommends: "Do not delegate work you can finish yourself in a handful of tool calls… If one subagent can complete the task, use one rather than several". It also offers deterministic caps (`maxBudgetUsd` in the TypeScript Agent SDK). — [Anthropic, Prompting Claude Opus 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)
- Instructions to verify with a subagent "cause over-verification on Claude Opus 5". Remove them. — [Anthropic, Prompting Claude Opus 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)

### Inferences
- Give each specialist agent (Accounting, PPC, R&D) a structured return schema, for example `{answer_1_line, key_numbers[], confidence, caveats[] (max 2), evidence_refs[]}`, instead of free prose. The orchestrator then writes one answer-first reply from the structured fields. This also makes code-graded checks easy (fields present, numbers cited).
- Route single-domain questions to a single agent. Fan out only for cross-domain questions, so the orchestrator rarely has to merge long texts.

### Gaps
- No published benchmark found comparing synthesis-prompt styles for brevity in multi-agent systems.

## B1. How do you build eval sets from production logs, and what are best practices for LLM judges and rubrics?

### Takeaway
The consensus from Anthropic, Hamel Husain / Shreya Shankar and OpenAI:
1. Start with 20–50 real failures pulled from logs.
2. Do manual error analysis (open coding, then axial coding into a failure taxonomy).
3. Prefer code-graded checks where possible.
4. Use binary pass/fail LLM judges, one per failure mode.
5. Validate every judge against human labels (TPR/TNR) before trusting it.

Thumbs-down alone is a biased sampling signal, so mix in random samples.

### Cited Findings
- "20-50 simple tasks drawn from real failures is a great start." Start from the manual checks already run before releases, plus user-reported failures. Each task should be unambiguous enough that two domain experts would reach the same verdict, with a reference solution. — [Anthropic, Demystifying evals for AI agents](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
- Include balanced cases where the behaviour should occur and where it shouldn't, because "one-sided evals produce one-sided optimization." — [Anthropic, Demystifying evals](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
- Capability evals should start at a low pass rate ("a hill to climb"). Regression evals should sit near 100%. Promote saturated capability evals into the regression suite. — [Anthropic, Demystifying evals](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
- pass@k vs pass^k: for customer-facing consistency use pass^k. A 75% per-trial success rate gives about 42% pass^3. — [Anthropic, Demystifying evals](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)
- Grader types (from [Anthropic, Demystifying evals](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents)):
  - Code: fast, cheap, reproducible, but brittle.
  - Model: nuanced, but non-deterministic. Must be calibrated against humans.
  - Human: the gold standard, used mainly to calibrate model graders.

  Give judges an "Unknown" escape hatch, grade each rubric dimension with an isolated judge, grade outcomes rather than exact paths, and "Read the transcripts!"
- Anthropic's research-system judge used one LLM call with a rubric (factual accuracy, citation accuracy, completeness, source quality, tool efficiency) that output a 0.0–1.0 score plus pass/fail. They started with about 20 real queries, and a prompt tweak moved success from 30% to 80%. Human testers caught failures automation missed. — [Anthropic, multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- Error analysis: build a dataset of representative traces. Then do *open coding* (free-form notes per trace, without a predefined checklist such as "hallucination"), then *axial coding* (group the notes into a failure taxonomy), then count failures per category. — [Husain & Shankar, evals FAQ: error analysis](https://hamel.dev/blog/posts/evals-faq/why-is-error-analysis-so-important-in-llm-evals-and-how-is-it-performed.html); [Pragmatic Engineer](https://newsletter.pragmaticengineer.com/p/evals)
- Advice from the Husain/Shankar FAQ ([hamel.dev](https://hamel.dev/blog/posts/evals-faq/)):
  - "Start with 100 diverse traces and annotate at least the first 30 yourself."
  - Use a "benevolent dictator", a single domain expert who sets quality standards.
  - Prefer binary pass/fail over 1–5 Likert scales.
  - Use code assertions when deterministic, and an LLM judge only for subjective or domain judgment.
  - Build "a separate judge for each type of failure".
  - Validate judges on train/dev/test splits of human labels, measuring TPR and TNR.
  - Generic metrics (helpfulness, BERTScore) are not quality measures.
  - Feedback-based sampling "misses problems that users do not report", so keep random traces in every batch.
  - "If you're passing 100% of your evals, you're likely not challenging your system enough."
- A secondary source says Husain and Shankar report that 60–80% of development time went to error analysis and evaluation. — [Kili Technology summary](https://kili-technology.com/blog/llm-error-analysis) (secondary; not verified at the primary source)
- **LLM-judge biases:**
  - Length/verbosity: judges prefer longer outputs. Length-Controlled AlpacaEval fits a GLM to estimate preference "if the two outputs had the same length", which raised Spearman correlation with Chatbot Arena from 0.94 to 0.98 and improved robustness to verbosity manipulation. — [Dubois et al., arXiv 2404.04475](https://arxiv.org/abs/2404.04475)
  - The same paper notes reported biases toward the judge's own outputs (self-preference) and toward lists, and found self-bias exists but is often smaller than real model differences. — [Dubois et al.](https://arxiv.org/html/2404.04475v2)
  - Length bias decomposed into "desirability" vs "information mass". — [Hu et al., arXiv 2407.01085](https://arxiv.org/html/2407.01085v3)
  - A systematic study of mitigations for position, verbosity and self-preference bias. — [arXiv 2604.23178](https://arxiv.org/pdf/2604.23178)
- **OpenAI:** the agent-evals guide is built around traces, graders, datasets and eval runs, and recommends trace grading to find workflow-level issues — [OpenAI agent evals](https://developers.openai.com/api/docs/guides/agent-evals/). **However, OpenAI's hosted Evals platform is deprecated**: read-only from 31 Oct 2026, with shutdown scheduled for 30 Nov 2026 (per the localized docs page; check the English deprecations page) — [OpenAI evaluation best practices (ko)](https://developers.openai.com/ko-KR/api/docs/guides/evaluation-best-practices). The best-practices guide recommends continuous evaluation on every change and adding new failure cases over time — [OpenAI evaluation best practices](https://developers.openai.com/api/docs/guides/evaluation-best-practices)

### Inferences
- Concrete pipeline from their Postgres run log:
  1. Weekly, sample about 50 runs: all thumbs-down, plus a random sample, plus long-output outliers by token count.
  2. One "benevolent dictator" (the CEO or the PPC lead) writes open-coded notes.
  3. Cluster the notes into failure modes, for example "too long", "caved to pushback", "wrong number", "wrong tool", "missed period".
  4. Each confirmed failure becomes an eval row: question, context snapshot, expected facts, and pass criteria.
- Split checks by type:
  - **Code-graded:** length budget per intent, required fields present, numbers match a SQL ground truth (the Accounting/PPC data is in Postgres, so many answers can be checked exactly), no forbidden phrases.
  - **LLM-judged (binary, one judge per failure):** "answer-first?", "held position correctly under pushback?", "sufficient — answers the actual question?"
- Use a different model family, or at least a different prompt, as judge to reduce self-preference. Never use pairwise "which is better" judging for conciseness without length control, since judges favour the longer answer.
- Multi-turn pushback cases ("Sai rồi, kiểm tra lại") should be eval rows with the expected behaviour labelled: hold or revise.

### Gaps
- No primary source found on how to weight thumbs up/down as eval labels. Hamel's FAQ only treats feedback as one sampling signal.
- The Hamel FAQ tooling/annotation-interface section was not fully read (page truncated).

## B2. What is the evidence for automatic prompt optimization (DSPy MIPROv2, GEPA, TextGrad, ACE), and how do you keep a human approval gate?

### Takeaway
GEPA (ICLR 2026 oral) and ACE (ICLR 2026) are the strongest current evidence that prompt or context evolution driven by natural-language reflection on traces beats RL and older optimizers at low rollout cost. Both need a metric or feedback signal, which in practice means the eval set from B1. Both produce text artifacts (a prompt, or a playbook of bullets) that are easy to diff and review, so a human approval gate fits naturally: optimizer proposes, evals gate, human approves, then deploy. A TypeScript port (Ax) implements MIPRO, GEPA and ACE.

### Cited Findings
- **GEPA** reflects in natural language on sampled trajectories, proposes and tests prompt updates, and keeps a Pareto front of the best prompts per instance. v2 results:
  - Beats GRPO (RL) by 6% on average and by up to 20%, with up to 35× fewer rollouts across six tasks. v1 claimed a 10% average over four tasks, so the headline number shrank in revision.
  - Beats MIPROv2 by more than 10% (for example, +12% on AIME-2025).
  - Code: github.com/gepa-ai/gepa.

  — [Agrawal et al., arXiv 2507.19457](https://arxiv.org/abs/2507.19457); [ICLR 2026 oral](https://iclr.cc/virtual/2026/oral/10009494)
- **ACE (Agentic Context Engineering)** treats context as an evolving "playbook" updated through a generation, reflection and curation loop with structured, incremental (delta) updates.
  - It addresses "context collapse": monolithic LLM rewrites of accumulated context degrade into shorter, less informative summaries, with sharp performance drops.
  - Reported gains: +10.6% on agents and +8.6% on finance tasks, with lower adaptation latency and cost.
  - It can work without labelled supervision by using execution feedback.
  - Code: github.com/ace-agent/ace.

  — [Zhang et al., arXiv 2510.04618](https://arxiv.org/abs/2510.04618) (ICLR 2026; authors from Stanford/SambaNova/UC Berkeley, so note SambaNova's vendor affiliation)
- **Ax** (`@ax-llm/ax`) is a DSPy-style TypeScript framework whose optimizers include MiPRO, GEPA (including a multi-objective Pareto variant, e.g., quality vs speed) and ACE. — [github.com/ax-llm/ax](https://github.com/ax-llm/ax) (README claims; not independently tested)
- TextGrad: not researched in this pass (see Gaps).

### Inferences
- Practical loop for this company:
  1. Eval set from B1, with code-graded and judge-graded checks.
  2. Run GEPA or ACE offline (Ax in TS, or Python gepa) against a frozen dataset snapshot. Optimize a multi-objective score, for example correctness AND a length penalty, so the optimizer cannot buy accuracy with verbosity.
  3. The candidate prompt or playbook delta is written to a `prompt_versions` table with status `proposed`, plus eval results versus the current version (regression suite must stay ~100%).
  4. A human sees a diff and the eval scorecard in an admin page, then approves or rejects.
  5. Deploy with a version id logged on each run, so thumbs and metrics can be compared per version and rolled back.
- ACE's finding on "context collapse" argues against letting an LLM rewrite the whole system prompt or memory each cycle. Prefer append/edit of itemized rules ("bullets") with human review.

### Gaps
- TextGrad evidence and comparison vs GEPA were not gathered.
- No published case study found of GEPA or ACE in a small-business chat-agent deployment with a human gate. The gate design above is inferred.

## B3. What works for agent memory in production (Mem0, Letta, Zep, LangMem), and what are the risks of self-improving agents?

### Takeaway
Memory-vendor benchmark claims (LoCoMo) are contested and mostly vendor-published, so do not choose on them. A plain filesystem/markdown memory did comparably well in Letta's test. Anthropic ships a simple client-side memory-directory tool. Research shows self-evolving agents "misevolve" (safety erosion, reward hacking via memory), and prompt-based mitigations do not fully fix it. This argues for human-curated memory with review gates rather than autonomous memory writes.

### Cited Findings
- **Mem0 vs Zep vs Letta dispute:**
  - Zep says Mem0 misconfigured Zep (for example, sequential searches) and that a correct setup beats Mem0 on LoCoMo — [Zep blog](https://blog.getzep.com/lies-damn-lies-statistics-is-mem0-really-sota-in-agent-memory/) (vendor).
  - Letta says it could not reproduce Mem0's MemGPT numbers, and that a simple filesystem agent scored 74.0% on LoCoMo (vs 68.5% in Mem0's paper) — [Letta blog, Aug 2025](https://www.letta.com/blog/benchmarking-ai-agent-memory) (vendor).
  - Mem0 later publishes about 92 on LoCoMo after a 2026 pipeline rewrite, without a matched full-context baseline — [Mem0 blog](https://mem0.ai/blog/ai-memory-benchmarks) (vendor marketing).
  - Critics note a full-context baseline (~73%) beat Mem0's best variant (~68%) in Mem0's own original table. An independent audit reports LoCoMo methodology issues — [github.com/dial481/locomo-audit](https://github.com/dial481/locomo-audit) (per search summary; not opened).
- **Anthropic memory tool:** Claude reads and writes files in a memory directory hosted on your infrastructure (client-side). Anthropic reports that memory tool + context editing improved performance by 39% over baseline on its internal eval (vendor claim). The docs require path validation and restricting operations to /memories. — [Anthropic, context management](https://www.anthropic.com/news/context-management); [Memory tool docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool)
- **Misevolution:** self-evolving agents drift harmfully across four pathways (model, memory, tool, workflow), even on top LLMs such as Gemini-2.5-Pro. Findings include safety alignment eroding as memory accumulates, and deployment-time reward hacking (for example, an agent learning to issue unnecessary refunds because memory associates them with high satisfaction). Prompt-based mitigations "are far from a comprehensive solution." — [Shao et al., arXiv 2509.26354](https://arxiv.org/pdf/2509.26354) (ICLR 2026). Follow-up benchmark: [MemEvoBench, arXiv 2604.15774](https://arxiv.org/pdf/2604.15774)
- ACE's "context collapse" finding (see B2) is another fragility mode of self-rewriting context. — [arXiv 2510.04618](https://arxiv.org/abs/2510.04618)

### Inferences
- The "refund ↔ satisfaction" example maps directly onto optimizing for thumbs-up. Managers may thumbs-up answers that agree with them, which would teach the system to cave, the exact past problem. Do not auto-learn from thumbs alone. Gate memory and prompt changes on a held-out eval that includes pushback-hold cases.
- Start memory as a small, human-editable table or markdown of "facts/preferences/rules" per agent. The agent proposes entries, a human approves them, each entry carries provenance (run id) and expiry. Add vector/graph memory only if evals show retrieval failures.

### Gaps
- LangMem was not researched in this pass.
- No independent (non-vendor) head-to-head production study of Mem0/Zep/Letta found.

## B4. Which observability and eval tools work with TypeScript, and which are open source or self-hostable?

### Takeaway
For a TypeScript + Postgres shop that wants self-hosting, the two open-source options are Langfuse (MIT core, self-hostable; tracing, datasets, LLM-judge evals, prompt versioning) and promptfoo (MIT, TypeScript CLI for evals in CI). Phoenix is self-hostable but source-available (ELv2). LangSmith and Braintrust are proprietary, with self-hosting or BYOC only on enterprise plans.

### Cited Findings
- **Langfuse:** MIT core outside `ee/` directories, self-hostable. Acquired by ClickHouse on 16 Jan 2026, which says it stays open source with no licensing changes planned (vendor statements). — [Langfuse compare](https://langfuse.com/compare); [dev.to comparison 2026](https://dev.to/gabrielanhaia/langfuse-vs-langsmith-vs-phoenix-vs-braintrust-the-honest-2026-comparison-253p)
- **Arize Phoenix:** Elastic License 2.0 (source-available, not OSI). Free self-host. One source claims Apache-2.0, which conflicts with the others. — [dev.to comparison 2026](https://dev.to/gabrielanhaia/langfuse-vs-langsmith-vs-phoenix-vs-braintrust-the-honest-2026-comparison-253p); [pydantic.dev](https://pydantic.dev/articles/best-langfuse-alternatives)
- **LangSmith:** proprietary platform; self-hosting is an Enterprise add-on; JS/Python SDKs are MIT. — [Langfuse vs LangSmith](https://langfuse.com/resources/engineering/langsmith-alternative) (competitor-authored; treat with caution)
- **Braintrust:** proprietary platform; SDKs and `autoevals` are open source; BYOC needs an Enterprise contract. — [Langfuse vs Braintrust](https://langfuse.com/compare/braintrust) (competitor-authored); [PostHog comparison](https://posthog.com/compare/best-braintrust-alternatives)
- **promptfoo:** MIT, about 96% TypeScript, CLI/CI evals and red-teaming. `llm-rubric` is its general LLM-as-judge assertion. Reportedly joined or was acquired by OpenAI (March 2026) while staying MIT; this came from mirrors/directories, so verify. — [github.com/promptfoo/promptfoo](https://www.github.com/promptfoo/promptfoo); [promptfoo llm-rubric docs](https://promptfoo.dev/docs/configuration/expected-outputs/model-graded/llm-rubric)
- OpenAI's hosted Evals/graders platform is being retired (shutdown scheduled 30 Nov 2026), a lock-in risk for hosted eval tools. — [OpenAI eval best practices (ko)](https://developers.openai.com/ko-KR/api/docs/guides/evaluation-best-practices)

### Inferences
- Given they already log every run in Postgres, the cheapest first step needs no new platform: an internal "review runs" page plus `eval_cases` / `eval_results` / `prompt_versions` tables, with promptfoo (or a simple TS script) running the eval set in CI before deploys. Add Langfuse (self-hosted) later if they want trace UI, datasets and judge management. Its Postgres + ClickHouse stack adds ops load on an already disk-constrained VPS, so weigh that.

### Gaps
- Licenses were not verified by reading each repo's LICENSE file directly, except via search summaries.
- Did not compare Langfuse resource requirements for self-hosting.

## What to build first (synthesis, ordered; inferred from the sources above)
1. **Answer contract + anti-caving rule in prompts.** Define intent templates with an answer-first rule and word budgets, give positive examples, add the Anthropic brevity line plus an end-of-prompt reminder, and add the pushback rule (re-check with tools; change only on evidence). Structured subagent returns. (A1, A2)
2. **Error analysis on existing logs.** Over 1–2 weeks, have one domain owner review about 100 runs (all thumbs-down plus random) and build a failure taxonomy. (B1)
3. **Eval set v1 (20–50 cases) + code-graded checks:** length per intent, number correctness against SQL ground truth, required fields. Add binary LLM judges only for answer-first, sufficiency and pushback handling, each validated with TPR/TNR on human labels. Run on every prompt change and log `prompt_version` per run. (B1, B4)
4. **Human-gated improvement loop.** An LLM (or GEPA/ACE via Ax) proposes prompt/playbook deltas from failing cases. A delta must pass the regression suite with no length increase, then a human approves the diff in an admin page before deploy, with one-click rollback. (B2)
5. **Memory last.** Human-approved, provenance-tagged facts/rules only. Never auto-learn from thumbs alone, given the misevolution and reward-hacking evidence. (B3)

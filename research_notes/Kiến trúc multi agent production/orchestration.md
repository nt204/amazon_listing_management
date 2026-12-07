# Production multi-agent orchestration architectures (late 2026) for a business-data Q&A and strategy-suggestion system (CEO orchestrator + Accounting / PPC / R&D agents)

Research date: 2026-12-04. Source dates are shown inline. "(secondary)" marks claims taken from summaries or search snippets rather than the original page.

## 1. Orchestrator-worker / supervisor vs handoff/swarm vs router vs single agent: what primary sources say

### Takeaway
The sources agree on a default order. Start with one agent plus tools, or a code-level router. Use an orchestrator that calls subagents as tools (supervisor / "manager" / AgentTool) only when the work divides cleanly by domain, can be read in parallel, or would overflow one context window. Use handoffs/swarm when a specialist should talk to the user directly. Avoid parallel *writers* and unstructured swarms. For a read-heavy, domain-separated Q&A system, the pattern that fits is an orchestrator (CEO) that calls Accounting / PPC / R&D as tools, keeps ownership of the final answer, and keeps any write/execute step single-threaded.

### Cited Findings
**Anthropic, "Building effective agents" (Dec 19 2024; older, though the page notes the tooling has changed since)**
- Distinguishes *workflows* (predefined code paths: prompt chaining, routing, parallelization, orchestrator-workers, evaluator-optimizer) from *agents* (the LLM directs its own process). Routing "classifies an input and directs it to a specialized follow-up task", for example sending easy questions to cheaper models. Orchestrator-workers fits "tasks whose subtasks can't be predicted in advance", and the orchestrator picks the subtasks at runtime — [Anthropic](https://www.anthropic.com/engineering/building-effective-agents)
- "Find the simplest solution possible, and increase complexity only when needed". A single LLM call with retrieval and examples is often enough. Frameworks "obscure prompts and responses", so start with the raw API and reduce abstraction for production — [Anthropic](https://www.anthropic.com/engineering/building-effective-agents)
- Tool design (ACI) deserves as much effort as HCI. The post's example: "poka-yoke" tools (requiring absolute file paths) removed a class of errors — [Anthropic](https://www.anthropic.com/engineering/building-effective-agents)

**Anthropic, "How we built our multi-agent research system" (Jun 13 2025)**
- Orchestrator-worker: a lead agent (Opus 4) plans and spawns subagents (Sonnet 4) that search in parallel. Subagents filter information and return condensed findings, and a separate CitationAgent attributes sources at the end — [Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)
- The multi-agent setup beat single-agent Opus 4 by **90.2%** on the internal research eval — [Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)
- **Good fit:** breadth-first queries, heavy parallelization, information larger than one context window, many complex tools. **Poor fit:** tasks that need shared context or have many inter-agent dependencies ("most coding tasks") — [Anthropic](https://www.anthropic.com/engineering/multi-agent-research-system)

**Cognition, "Don't Build Multi-Agents" (Jun 12 2025)**
- Two principles: "share context / share full agent traces, not just individual messages", and "actions carry implicit decisions". Subagents acting on unstated assumptions produce conflicting results. In the Flappy Bird example, one subagent built a Mario-style background and another built a bird that didn't match it — [Cognition](https://cognition.com/blog/dont-build-multi-agents)
- Recommended default: a single-threaded linear agent. For long tasks, a separate LLM compresses history (Cognition fine-tuned a small model for this). The post says OpenAI Swarm and AutoGen "push concepts which I believe to be the wrong way" — [Cognition](https://cognition.com/blog/dont-build-multi-agents)
- It notes that Claude Code subagents only answer well-defined questions and never run in parallel with the main agent. Their value is keeping investigative work out of the main agent's history — [Cognition](https://cognition.com/blog/dont-build-multi-agents)

**Cognition, "Multi-Agents: What's Actually Working" (Apr 22 2026)**, a refinement of the 2025 essay, not a reversal
- Works: **single-writer, multi-contributor** ("writes stay single-threaded"). Read-only subagents (search, context gathering) are "the most established" case. Also: a clean-context generator→verifier loop (the reviewer sees only the diff), a "smart friend" pattern where a small primary model calls a bigger model as a tool with a fork of the context, cross-frontier model routing, and early manager→child delegation ("map-reduce-and-manage") — [Cognition 2026](https://cognition.com/blog/multi-agents-working)
- Still failing: parallel-writer swarms ("mostly a distraction"). Managers that are overly prescriptive. Children that don't report discoveries to siblings, and agents that assume shared state. The open problems are about communication: when to escalate and how to hand over context without overloading the receiver — [Cognition 2026](https://cognition.com/blog/multi-agents-working)

**OpenAI Agents SDK (JS) docs, "Agent orchestration" (current docs, accessed Dec 2026)**
- **Agents as tools (manager):** the manager keeps the conversation and calls specialists through `agent.asTool()`. Use it when "one agent should own the final answer, combine outputs from several specialists, or enforce shared guardrails in one place" — [OpenAI Agents JS](https://openai.github.io/openai-agents-js/guides/multi-agent/)
- **Handoffs:** a triage agent routes to a specialist, which becomes the active agent and speaks directly to the user. Use when you want focused prompts or different models per specialist. The two patterns can be combined — [OpenAI Agents JS](https://openai.github.io/openai-agents-js/guides/multi-agent/)
- **Orchestrating via code** is "more predictable in speed, cost and performance". The docs' examples: classify with structured output and pick an agent, chain agents, loop a worker with an evaluator, run independent agents in parallel with `Promise.all` — [OpenAI Agents JS](https://openai.github.io/openai-agents-js/guides/multi-agent/)
- OpenAI's "A practical guide to building agents" (2025): maximize a single agent first, and split across agents as tool count and logic complexity grow. It describes a manager pattern (agents as tools) and a decentralized pattern (one-way handoffs between peers) — (secondary, PDF not opened) [OpenAI guide](https://cdn.openai.com/business-guides-and-resources/a-practical-guide-to-building-agents.pdf), [summary](https://www.maginative.com/article/how-to-build-ai-agents-a-detailed-practical-guide-from-openai/)

**Google ADK (dev guide Dec 16 2025)**
- Coordinator/dispatcher pattern. Specialists are either `sub_agents`, where the LLM-driven transfer hands control and the duty to answer the user to the sub-agent, or `AgentTool`s, where the coordinator calls the specialist like a function and keeps control. Google Cloud's guidance is that multi-step requests often need AgentTool so the root stays in the loop. Deterministic `SequentialAgent` / `ParallelAgent` / `LoopAgent` handle fixed flows. Parallel agents share session state and should write to unique keys to avoid races. Each agent has only one parent — (secondary, search summary) [Google Developers blog](https://developers.googleblog.com/developers-guide-to-multi-agent-patterns-in-adk/), [adk.dev patterns](https://adk.dev/workflows/patterns/)

**LangChain, "Benchmarking Multi-Agent Architectures" (Jun 10 2025)**
- On τ-bench retail with gpt-4o and 0–6 synthetic "distractor" domains (19 tools each): the single agent drops sharply once there are ≥2 distractor domains and is slightly better with 1. Swarm slightly beats supervisor. Supervisor and swarm token use stays flat as domains are added, while the single agent's token use rises — [LangChain](https://www.langchain.com/blog/benchmarking-multi-agent-architectures)
- The supervisor's gap comes from a "telephone game": the supervisor paraphrases sub-agent output. Fixes were (a) removing handoff/routing messages from sub-agent context and (b) a `forward_message` tool that passes sub-agent output to the user verbatim. Together these gave a "nearly 50%" improvement. The post recommends the supervisor as the most broadly compatible pattern — [LangChain](https://www.langchain.com/blog/benchmarking-multi-agent-architectures)

**Google Research / MIT et al., "Towards a Science of Scaling Agent Systems" (arXiv 2512.08296, Dec 2025, revised Apr 2026)**
- 180 configurations, 5 architectures. Independent parallel agents (no communication) amplified errors about **17.2×**. Centralized (orchestrator) systems held this to about **4.4×**, because the orchestrator acts as a "validation bottleneck". Centralized coordination gave +80.8% on parallelizable tasks, while decentralized did better on web navigation. The benefit depends on the task — (secondary, search summary; figures differ slightly between versions: 80.9% on the blog) [arXiv](https://arxiv.org/abs/2512.08296), [Google Research blog](https://research.google/blog/towards-a-science-of-scaling-agent-systems-when-and-why-agent-systems-work/)

### Inferences
- The three domains (Accounting, PPC, R&D) are mostly **read/analyze** work over separate data, with few inter-agent write dependencies. That matches the conditions where Anthropic, Cognition 2026 and LangChain all report orchestrator/supervisor gains. It is not the shared-state coding case where Cognition warns against multi-agent.
- **Agents-as-tools (manager/AgentTool) rather than handoffs** suits this system for four reasons. Users ask through Lark/Telegram/web, so one voice should answer. Strategy suggestions need cross-domain synthesis ("PPC ACoS rose but margin from accounting is fine…"). Guardrails (read/propose/execute) should sit in one place. OpenAI and Google docs both name these as the reasons to keep a manager in control.
- The LangChain "telephone game" result argues for letting a domain agent's structured answer (tables, numbers) pass to the user verbatim or nearly so, instead of having the CEO re-paraphrase the numbers. This matters for accounting figures (see memory note: injected notes caused fabricated numbers).
- The Google scaling paper supports a centralized orchestrator over independent parallel agents for error containment, but only if the orchestrator actually verifies.

### Gaps
- I could not open the OpenAI "practical guide" PDF. Its exact thresholds (for example on tool count) are unverified.
- The ADK details come from search summaries, and I did not check the current API names.
- The 2026 CooperBench claim (success roughly 50%→25% when two coding agents edit shared files) appeared only in a secondary guide (13labs) and is unverified.

## 2. Context engineering for multi-agent systems

### Takeaway
Give each subagent an isolated, clean context with an explicit brief (objective, output format, tools/sources, boundaries). Have it return a condensed result, about 1–2k tokens, or a *reference* to stored output. Keep plans and long-term memory outside the context window (notes or a memory store), and retrieve data just in time through tools instead of preloading it.

### Cited Findings
- Each subagent needs "an objective, an output format, guidance on the tools and sources to use, and clear task boundaries". Vague briefs caused duplicated searches and gaps — [Anthropic research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- Subagents return condensed findings. For large outputs they write to external storage and pass "lightweight references" back, which reduces information loss and token overhead — [Anthropic research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- The lead saves its plan to memory because context beyond 200k tokens gets truncated. Agents summarize completed phases, store the essentials externally, and can spawn fresh subagents with clean context — [Anthropic research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- "Effective context engineering for AI agents" (Sep 29 2025): sub-agents may use tens of thousands of tokens but return "a condensed, distilled summary… often 1,000–2,000 tokens", keeping detailed search context isolated. Other techniques: compaction (maximize recall first, then precision; clearing old tool results is the lightest form), structured note-taking / a memory tool outside the window, and just-in-time retrieval with lightweight identifiers. Hybrid works well: preload a little (like CLAUDE.md) plus runtime exploration — [Anthropic context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- Context rot: recall degrades as token count grows, as a gradient rather than a cliff, because of a finite "attention budget" — [Anthropic context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- Bloated, overlapping tool sets are a top failure: "If a human engineer can't definitively say which tool should be used… an AI agent can't be expected to do better" — [Anthropic context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- Cognition 2025 argues the opposite on sharing: share full traces, because summaries lose implicit decisions — [Cognition](https://cognition.com/blog/dont-build-multi-agents). Cognition 2026 refines this. **Reviewers/verifiers work best with clean, unshared context.** The "smart friend" gets a forked full context. A "communication bridge" filters subagent findings through the user's stated decisions so out-of-scope suggestions don't loop back — [Cognition 2026](https://cognition.com/blog/multi-agents-working)
- LangChain: strip routing/handoff messages from the sub-agent's context so it focuses on its task — [LangChain](https://www.langchain.com/blog/benchmarking-multi-agent-architectures)
- Vercel AI SDK: a subagent is a `ToolLoopAgent` called inside a tool's `execute`. `toModelOutput` controls which tokens of the subagent's output the parent model sees, so the full output can go to the UI while only a summary goes to the parent — (secondary/docs snippet) [AI SDK subagents](https://ai-sdk.dev/docs/agents/subagents)
- ADK: parallel agents writing shared session state should use unique keys — (secondary) [Google Developers blog](https://developers.googleblog.com/developers-guide-to-multi-agent-patterns-in-adk/)

### Inferences
- For this system, the CEO passes each domain agent a **structured brief**: the user question, the resolved entities (store, SKU/ASIN, date range), the output schema (numbers plus provenance query plus caveats), and the boundary "read only; propose, don't execute". The CEO keeps the user conversation and memory. Domain agents stay mostly stateless per call, apart from their own domain knowledge and skills.
- Domain agents should return a **typed result** (zod schema: `answer`, `key_numbers[]` with source query/run-log id, `confidence`, `assumptions`, `suggested_actions[]`). Large tables should be stored (for example in the run-log table) and returned by reference, as in Anthropic's "lightweight references".
- Memory placement: conversation memory and user preferences belong to the orchestrator. Domain facts (glossaries, metric definitions such as how ACoS or referral fee are computed) belong in each domain agent's system prompt or tools. Following the "no notes inside assistant history" memory, don't inject derived numbers into history; re-query instead.

### Gaps
- I found no primary-source benchmark comparing "shared full trace" vs "brief + summary" for business-analytics agents specifically.

## 3. Routing by complexity, parallel vs sequential, cost and latency

### Takeaway
Scale effort to the query explicitly: a simple question goes to one agent (or the orchestrator answers directly) with a few tool calls; a cross-domain comparison goes to 2–4 parallel subagents. Multi-agent costs roughly 15× chat tokens (single agents roughly 4×), so route simple questions cheaply, preferably with a code-level classifier or cheaper model, and run domain agents in parallel only when they are independent.

### Cited Findings
- Agents use about **4×** the tokens of chat, and multi-agent systems about **15×**. On BrowseComp, token usage explained **80%** of performance variance; tool-call count and model choice explained most of the rest. "Multi-agent systems work mainly because they help spend enough tokens" — [Anthropic research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- Effort-scaling rules embedded in the prompt: simple fact-finding → 1 agent, 3–10 tool calls. Direct comparisons → 2–4 subagents, 10–15 calls each. Complex research → 10+ subagents. Without these rules, agents spawned many subagents for simple queries — [Anthropic research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- Parallelism (the lead spawns 3–5 subagents in parallel, each using 3+ tools in parallel) cut research time by **up to 90%** on complex queries. Synchronous subagent execution remains a bottleneck, and async execution is future work — [Anthropic research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- Routing workflow: classify the input and send it to a specialized prompt or a cheaper model — [Anthropic BEA](https://www.anthropic.com/engineering/building-effective-agents). Orchestration via code (structured-output classification, then choose the agent; `Promise.all` for parallel) is "more predictable in speed, cost and performance" — [OpenAI Agents JS](https://openai.github.io/openai-agents-js/guides/multi-agent/)
- The supervisor uses more tokens than swarm because of its translation step. Single-agent tokens grow with irrelevant domains, while multi-agent tokens stay flat — [LangChain](https://www.langchain.com/blog/benchmarking-multi-agent-architectures)
- Cost-tiering: Anthropic uses a stronger lead with cheaper workers (Opus lead, Sonnet subagents) — [Anthropic research system](https://www.anthropic.com/engineering/multi-agent-research-system). Cognition uses the reverse "smart friend" pattern: a cheap, fast primary escalates to a big model as a tool. It works only when the primary is strong enough to know when to escalate — [Cognition 2026](https://cognition.com/blog/multi-agents-working)

### Inferences
- Use a **two-tier router**. First a cheap classifier (a small model with structured output, or rules) labels the request: `single-domain-simple | single-domain-deep | cross-domain | action-request | chit-chat`. Single-domain-simple questions go straight to that domain agent, or to the CEO with that domain's read tools, so there is no CEO→agent→CEO round trip and no 15× multiplier. Cross-domain or strategy questions go to the CEO, which fans out to domain agents in parallel (`Promise.all`) and synthesizes.
- Put explicit effort budgets in the CEO prompt (max subagents per query, max tool calls per subagent), copying Anthropic's scaling rules.
- Latency matters for chat channels (Lark/Telegram). Parallel fan-out plus streaming a "working on it" status is the usual mitigation, with care given Anthropic's note that excessive status updates were a failure mode.

### Gaps
- I found no published token or latency figures specifically for business-intelligence / SQL-analytics multi-agent systems. Measure on your own run log.

## 4. Failure modes (MAST and follow-ups) and mitigations

### Takeaway
Most multi-agent failures come from system design and specification (about 44%), inter-agent misalignment (about 32%) and weak verification (about 24%), more than from model capability. Production mitigations: tight role/task specs, explicit termination and effort budgets, multi-level verification (including a clean-context verifier), central orchestration for error containment, tracing and checkpoints.

### Cited Findings
- MAST ("Why Do Multi-Agent LLM Systems Fail?", Cemri et al., UC Berkeley; arXiv 2503.13657, v1 Mar 2025, v3 Oct 2025, preprint): 1,600+ traces across 7 MAS frameworks, 14 failure modes in 3 categories, human κ=0.88 — [arXiv](https://arxiv.org/abs/2503.13657)
- Prevalence ([arXiv v3 HTML](https://arxiv.org/html/2503.13657v3); the category totals are my sums of the per-mode figures):
  - **System design: about 44.2%.** Disobey task spec 11.8%, disobey role spec 1.5%, **step repetition 15.7%**, loss of history 2.8%, **unaware of termination 12.4%**.
  - **Inter-agent misalignment: about 32.4%.** Conversation reset 2.2%, fail to ask clarification 6.8%, task derailment 7.4%, information withholding 0.85%, ignored other agent's input 1.9%, **reasoning-action mismatch 13.2%**.
  - **Task verification: about 23.5%.** Premature termination 6.2%, no or incomplete verification 8.2%, **incorrect verification 9.1%**.
- Interventions on ChatDev: better role specs gave +9.4%, a workflow where the "CEO has final say" gave +9.4%, and a high-level objective-verification step gave **+15.6%**. Tactical fixes were inconsistent, and success stayed low, so the authors argue for structural redesign and multi-level verification. Superficial verifiers ("compiles", "no TODOs") are inadequate — [arXiv v3](https://arxiv.org/html/2503.13657v3)
- Production failures Anthropic observed: spawning 50 subagents for simple queries, endless searching for nonexistent sources, duplicated work, excessive status updates, continuing after enough results. Mitigations: effort-scaling rules in prompts, explicit delegation briefs, a tool-testing agent that rewrote tool descriptions (−40% task time), checkpoint-based resumption plus retries, full production tracing that monitors decision patterns (not conversation content), rainbow deploys, and end-state evaluation for stateful tasks. Evaluation started with about 20 real queries plus an LLM-as-judge rubric (factual accuracy, citation accuracy, completeness, source quality, tool efficiency), with human testers to catch bias — [Anthropic research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- 2025–26 follow-up: independent parallel agents amplify errors about 17.2×, centralized about 4.4× (orchestrator as validation bottleneck) — (secondary) [arXiv 2512.08296](https://arxiv.org/abs/2512.08296)
- Cognition 2026: parallel writers produce conflicting implicit decisions. Over-prescriptive managers, children assuming shared state, and siblings not sharing discoveries all fail. Clean-context reviewers work — [Cognition 2026](https://cognition.com/blog/multi-agents-working)
- LangChain: supervisor paraphrase loss ("telephone game"), mitigated by verbatim forwarding — [LangChain](https://www.langchain.com/blog/benchmarking-multi-agent-architectures)

### Inferences (mapping to this system)
- **Step repetition / termination (28%)** maps to a hard max-steps per agent, an effort budget, and dedup of identical SQL calls in the tool layer.
- **Task/role spec** maps to one zod-typed brief per domain agent and clear, non-overlapping tool sets: the Accounting tools must not also answer PPC spend questions unless intended.
- **Reasoning-action mismatch / incorrect verification** maps to a deterministic number check. Every figure in the final answer must trace back to a tool result in the run log. An optional clean-context "verifier" pass checks the numbers against the tool outputs before sending, which is the MAST +15.6% intervention and Cognition's clean reviewer.
- **Fail to ask clarification** maps to letting the CEO ask the user (store? date range?) before fanning out.
- Execute-level actions (bid changes etc.) should stay **single-writer**: only one agent at a time can hold execute permission, behind propose→human-approve, consistent with Cognition's single-writer rule.

### Gaps
- The MAST data covers mostly coding/math frameworks (ChatDev, MetaGPT, AG2…) with older models (GPT-4, Claude 3). I found no failure taxonomy measured specifically on business-analytics agents or on 2026-era models.

## 5. TypeScript frameworks in 2026: adopt vs keep own core

### Takeaway
All the major TS options now implement the same basic primitive: a subagent is an agent wrapped as a tool, plus optional handoffs and code-level workflows. Since the company already has a thin core (zod tools, permission levels, read-only guard, run log), the evidence favors **keeping the own core** and adding an `agentAsTool()` primitive, borrowing designs (output mapping like `toModelOutput`, delegation hooks, abort propagation, effort budgets) rather than adopting a framework. This matches Anthropic's advice to keep abstraction low in production.

### Cited Findings
- **Mastra:** supervisor agents (added in `@mastra/core` 1.8.0) coordinate subagents through `generate/stream`. Delegation is driven by the supervisor's instructions plus each subagent's `description`. Lifecycle hooks can monitor, modify or reject a delegation, and the `abortSignal` is forwarded to subagents. The older `.network()` API is **deprecated**, with a migration guide to supervisors. The current line is about 1.5x (1.50–1.51 seen) — (secondary, docs mirrors) [Mastra supervisor docs](https://mastra.ai/docs/agents/supervisor-agents.md), [migration](https://mastra.ai/reference/migrations/network-to-supervisor)
- **Vercel AI SDK (v6, v7 docs exist):** `ToolLoopAgent` is the default agent implementation, and `Agent` is an interface you can implement yourself. Subagents are tools whose `execute` runs another agent, and `toModelOutput` limits what the parent sees — (secondary/docs) [AI SDK 6 blog](https://vercel.com/blog/ai-sdk-6), [AI SDK subagents](https://ai-sdk.dev/docs/agents/subagents)
- **OpenAI Agents SDK JS:** `agent.asTool()` for the manager pattern, handoffs, and code orchestration (`Promise.all`, evaluator loops) are documented — [OpenAI Agents JS](https://openai.github.io/openai-agents-js/guides/multi-agent/)
- **LangGraph:** the `langgraph_supervisor` package ships the forward-message and handoff-stripping options from the benchmark — [LangChain](https://www.langchain.com/blog/benchmarking-multi-agent-architectures)
- **Anthropic:** frameworks "often create extra layers of abstraction that can obscure the underlying prompts and responses"; start with the API and reduce abstraction for production — [Anthropic BEA](https://www.anthropic.com/engineering/building-effective-agents)

### Inferences
- Adopting Mastra or the OpenAI SDK would duplicate the existing permission and run-log layer, and the OpenAI SDK is OpenAI-first while this system uses Claude. Vercel AI SDK is the lightest option if a library is wanted at all: it is provider-agnostic and fits Next.js, and `Agent` can be implemented over the own core. Mastra makes sense only if they want its memory, workflows and observability as a package.
- **Concrete recommendation for this system:**
  1. **Router (code + cheap model)** in front. Simple single-domain questions go directly to one domain agent.
  2. **CEO orchestrator = manager / agents-as-tools.** Tools `ask_accounting`, `ask_ppc`, `ask_rnd` (plus a few read tools of its own). It owns the user conversation, memory and final answer. It fans out in parallel for cross-domain questions, with effort budgets in the prompt.
  3. **Domain agents = isolated context, typed brief in, typed result (about 1–2k tokens plus run-log references) out.** Read and propose permissions only by default. Numbers are forwarded verbatim (no paraphrase).
  4. **Single writer.** Execute actions only through a propose→approve flow, never parallel.
  5. **Verification step** (deterministic number-provenance check, plus an optional clean-context LLM verifier for strategy suggestions).
  6. **Tracing / evals.** Reuse the run log, start with about 20 real user questions per domain, and judge on factual accuracy, number provenance, completeness and tool efficiency.

### Gaps
- I did not retrieve primary docs for the **Claude Agent SDK** subagent model or **LangGraph.js** maturity/star counts in this session. I did not verify GitHub stars or maintenance metrics for the framework repos.
- The Mastra and AI SDK details come from docs mirrors and search summaries. Verify exact APIs against the installed versions.

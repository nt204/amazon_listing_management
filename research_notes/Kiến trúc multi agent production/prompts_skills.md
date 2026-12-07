# System prompts, subagent briefs and Agent Skills for production multi-agent systems (Dec 2026)

Scope: orchestrator plus 3 domain agents (Accounting, Amazon PPC, R&D/niche research) on Claude, TypeScript/Next.js, own thin agent core. Sources checked 2026-12-04. Anthropic docs moved from docs.claude.com / docs.anthropic.com to platform.claude.com (302 redirect observed).

## Q1. What do the primary sources say about system prompt structure ("right altitude"), examples and tool descriptions?

### Takeaway
Write prompts as heuristics with stated reasons, not long rule lists. Split them into labeled sections, use a few canonical examples instead of edge-case rules, and add instructions only to fix failures seen in evals. Current Claude models (Opus 5 / 5.5 generation) follow prompts closely. Shouting (CRITICAL/MUST), "double-check" steps and "use subagents" pushes now cause overtriggering, extra verification and verbosity. Ask for conciseness explicitly.

### Cited Findings
**Altitude and structure**
- The right altitude is "the Goldilocks zone between two common failure modes": "specific enough to guide behavior effectively, yet flexible enough to provide the model with strong heuristics." The two failures are brittle hardcoded if-else logic and vague high-level guidance. — [Anthropic, Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- Start with a minimal prompt on the best model, then add instructions and examples only for failures you observe. — [same](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- Split prompts into sections (background information, instructions, tool guidance, output description), delimited with XML tags or Markdown headers. Exact formatting "may matter less as models improve." — [same](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- Don't stuff prompts with edge-case rules. Curate "a set of diverse, canonical examples that effectively portray the expected behavior of the agent." — [same](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- Multi-agent research system: "Our prompting strategy focuses on instilling good heuristics rather than rigid rules." — [Anthropic, How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- Explain why an instruction matters. The doc contrasts "NEVER use ellipses" (less effective) with the same rule plus its reason (more effective). Even one sentence of role in the system prompt helps. — [Claude prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices) (page covers Fable/Mythos 5.x, Opus 4.6–5.5, Sonnet 4.6–5.5, Haiku 4.5/5.5)

**Overtriggering and aggressive language**
- "If your prompts were designed to reduce undertriggering on tools or skills, these models might now overtrigger. The fix is to soften any aggressive language. Where you might have said 'CRITICAL: You MUST use this tool when...', you can use more normal prompting such as 'Use this tool when...'." Also: "If in doubt, use [tool]" causes overtriggering. Use the `effort` setting as a fallback. — [Claude prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices)
- Sample blocks `<default_to_action>` (implement rather than suggest) and `<do_not_act_before_instructions>` ("default to providing information, doing research, and providing recommendations rather than taking action"). The second fits agents that write money-affecting changes (PPC bids, accounting entries). — [same](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices)
- Anti-hallucination block `<investigate_before_answering>`: "Never speculate about code you have not opened… investigate and read relevant files BEFORE answering." This adapts to "never state a number you have not fetched with a tool." — [same](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices)
- Parallel tool calls are steerable with a `<use_parallel_tool_calls>` block, up to "about 100 percent." — [same](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices)

**Conciseness and scope (Opus 5 specific, relevant to "vừa đủ")**
- Opus 5 default responses "run longer than prior Opus models'." Effort "controls how much the model thinks rather than how much it says," so ask for brevity in the prompt. Sample: "Keep responses focused, brief, and concise. Keep disclaimers and caveats short, and spend most of the response on the main answer. When asked to explain something, give a high-level summary unless an in-depth explanation is specifically requested." In long prompts, also add `<tone_preference>Keep outputs reasonably concise.</tone_preference>` near the end. — [Prompting Claude Opus 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)
- Remove explicit verification instructions ("include a final verification step", "use a subagent to verify", "double-check your answer"). They cause over-verification. The model already self-corrects. — [same](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)
- Scope guard sample: "Deliver what was asked, at the scope intended. Make routine judgment calls yourself, and check in only when different readings of the request would lead to materially different work… Finish the whole task, and stop short of actions that are clearly beyond what was asked." — [same](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)
- Progress-narration sample: "Before your first tool call, say in one sentence what you're about to do… When you finish, lead with the outcome." Positive examples of the wanted style work better than "don't" rules. — [same](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)
- Written deliverables are also long: "Match the length of written documents to what the task needs… do not pad with filler sections, redundant summaries, or boilerplate." — [same](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)
- Review prompts that say "only report high-severity issues" are followed literally and report less. Ask for everything and filter in a separate pass. — [same](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)
- Asking the model to write out its reasoning verbatim or in a fixed format may be refused (`reasoning_extraction`). Ask for a short explanation instead, or read summarized thinking blocks. — [same](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)

**OpenAI GPT-5 guide (cross-vendor confirmation)**
- Contradictory or vague instructions "can be more damaging to GPT-5 than to other models." Its healthcare example pairs a "never schedule without consent" rule with "auto-assign the earliest same-day slot without contacting the patient"; the fix was to resolve the conflict explicitly. — [OpenAI GPT-5 prompting guide](https://developers.openai.com/cookbook/examples/gpt-5/gpt-5_prompting_guide)
- Eagerness control: a `<context_gathering>` block ("Get enough context fast. Parallelize discovery and stop as soon as you can act"), optional fixed tool-call budgets ("an absolute maximum of 2 tool calls") with an escape hatch, and explicit stop conditions. Safe and unsafe actions get different uncertainty thresholds (checkout lower than search). — [same](https://developers.openai.com/cookbook/examples/gpt-5/gpt-5_prompting_guide)
- Metaprompting: ask the model which phrases to add or delete for consistent behavior, with minimal edits. — [same](https://developers.openai.com/cookbook/examples/gpt-5/gpt-5_prompting_guide)

### Inferences
- Rule of thumb: every line in a system prompt should either change behavior on an eval case or give a reason. Business facts go in skills or tools, not the system prompt (see Q3).
- On the Opus 5 generation, the main risks are over-delegation, over-verification and long answers, not under-use of tools. Templates should damp these.
- **Template A: Orchestrator system prompt (skeleton)**
```
<role>
You are the operations assistant for {Company}, an Amazon seller. You answer staff questions
and route work to three specialist agents. Users are Vietnamese staff; reply in Vietnamese.
</role>

<context>
Today: {date}. User: {name, role, stores they can see}. Stores: {list}. Currency: USD (VND for payroll).
</context>

<how_to_work>
- Answer directly when you can with your own read-only tools or one quick lookup.
- Delegate to a specialist only when the task needs its data or tools:
  accounting_agent (P&L, settlements, reconciliation, KPI), ppc_agent (campaigns, bids,
  search terms, ACoS/TACoS), research_agent (niches, competitor ASINs, trends).
- Use one specialist if one can do it; run several in parallel only for independent parts.
  Do not delegate to double-check a specialist's answer.
- Every number you state must come from a tool or specialist result in this conversation.
  If you lack it, say what is missing; do not estimate. (Staff act on these numbers.)
- Actions that change money or live campaigns: show the plan and ask for confirmation first.
</how_to_work>

<delegation_brief>
When delegating, write the brief using the format in {brief template}. Include IDs, date
ranges and store, and say what was already ruled out.
</delegation_brief>

<output>
Lead with the answer in 1–3 sentences, then only the supporting figures that matter
(a small table if comparing). No restating the question, no generic caveats.
</output>
<tone_preference>Keep outputs reasonably concise.</tone_preference>
```
- **Template B: Domain agent system prompt (example: PPC)**
```
<role>You are the Amazon PPC specialist for {Company}. You are called by the orchestrator,
not by end users directly; your reader is another agent that will summarize for staff.</role>

<domain_rules>  (only rules the model cannot infer; give the reason)
- Target ACoS per product comes from tool get_targets, not general benchmarks, because
  margins differ per SKU.
- Data for the last 2 days is incomplete (attribution lag), so exclude it from bid decisions.
</domain_rules>

<skills>{catalog: name + description of ppc-* skills}; load one with read_skill when relevant.</skills>

<boundaries>
- Read tools: free to use. Write tools (update_bid, add_negative): only when the brief says
  mode=apply; otherwise return proposed changes.
- Stay within the store/date range given in the brief.
</boundaries>

<return_format>  (see Template D)</return_format>
```

### Gaps
- No Anthropic source gives a numeric ideal system prompt length. Guidance is qualitative ("minimal", "right altitude").
- Google ADK docs were not fetched (tool-call budget). ADK's guidance on agent `description` fields for routing is not covered here.

## Q2. What should a delegation brief contain, and how should subagents return results?

### Takeaway
Anthropic's multi-agent research system gives four required brief fields: objective, output format, tools/sources guidance and task boundaries. Effort is scaled by task complexity. Subagents should explore in their own context and return a condensed result of about 1–2k tokens. Large outputs go to storage, and the subagent returns a reference to them. Opus 5 over-delegates by default, so cap delegation in both the prompt and the code.

### Cited Findings
- Each subagent needs "an objective, an output format, guidance on the tools and sources to use, and clear task boundaries." "Without detailed task descriptions, agents duplicate work, leave gaps, or fail to find necessary information." — [Anthropic multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- Effort scaling: "Simple fact-finding requires just 1 agent with 3-10 tool calls"; "direct comparisons might need 2-4 subagents with 10-15 calls each"; complex research ">10 subagents with clearly divided responsibilities." The lead runs "3-5 subagents in parallel." — [same](https://www.anthropic.com/engineering/multi-agent-research-system)
- Cost: agents use "about 4× more tokens than chat interactions," and multi-agent systems "about 15× more." Token usage "explains 80% of the variance" on BrowseComp. — [same](https://www.anthropic.com/engineering/multi-agent-research-system)
- Artifacts: "Subagents call tools to store their work in external systems, then pass lightweight references back to the coordinator." This avoids information loss and token overhead from copying outputs through history. — [same](https://www.anthropic.com/engineering/multi-agent-research-system)
- Evaluating state-changing agents: judge "whether it achieved the correct final state," not the exact process. Start evals immediately with small samples. Use LLM-as-judge plus human review. — [same](https://www.anthropic.com/engineering/multi-agent-research-system)
- Subagents return condensed summaries, "often 1,000-2,000 tokens." — [Anthropic context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- Delegation damping sample (Opus 5): "Delegate to a subagent only for large tasks that are genuinely independent and parallelizable… Do not delegate work you can finish yourself in a handful of tool calls, and do not use subagents to verify or double-check your own work. If one subagent can complete the task, use one rather than several, and keep spawn counts low." With a custom system prompt you must add such an instruction yourself. In Claude Code/Agent SDK, hard caps are `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`, `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS` and `maxBudgetUsd`. — [Prompting Claude Opus 5](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5)
- General best practices give a sample for when to use subagents: parallel work, isolated context, independent workstreams. Work directly for "simple tasks, sequential operations… or tasks where you need to maintain context across steps." — [Claude prompting best practices](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices)
- Agent Skills integration guide mentions running a skill in a subagent that "returns a summary of its work to the main conversation" as an optional pattern. — [agentskills.io integrate](https://agentskills.io/integrate-skills)

### Inferences
- A thin agent core can't rely on Claude Code's env caps. Enforce caps in TypeScript: max parallel subagents (for example 3), max depth 1 (specialists cannot spawn), and a per-run token or USD budget.
- Use a structured return (JSON or fixed headings) so the orchestrator can show figures without re-summarizing. The "game of telephone" risk is highest for numbers, so return figures plus a `data_ref` (saved query ID, report row IDs) that the UI can render directly.
- **Template C: Delegation brief (orchestrator → specialist)**
```
<brief>
objective: {one sentence: the decision or answer the user needs, and why}
context: {store_id, marketplace, date range (absolute dates), SKUs/ASINs/campaign IDs,
          user role; relevant facts already known — pass IDs, not prose}
already_known_or_ruled_out: {so the agent doesn't redo it}
scope: {in: ... | out: ...}; mode: {read_only | propose | apply}
sources_and_tools: {preferred tools/skills, e.g. "use ppc-bid-rules skill; DB tables X";
                    what NOT to use}
effort: {quick (≤5 tool calls) | standard (≤15) | deep}
output: {return format below; answer language}
done_when: {explicit stop condition}
</brief>
```
- **Template D: Specialist return format (≈ ≤300–1,500 tokens)**
```
status: done | partial | blocked
answer: 1–3 sentences answering the objective directly
key_figures: [{metric, value, unit, period, source_tool/query_id}]
proposed_actions: [{action, target_id, from→to, reason}]   (only if mode≠read_only)
caveats: only items that change the decision (data gaps, lag, assumptions)
data_ref: {saved report/query IDs or file paths for full detail}
needs_from_user: (if blocked) the single question to ask
```

### Gaps
- Anthropic does not publish the exact text of the research-system lead-agent prompt in the article. Its open-source cookbook prompts (anthropic-cookbook "agents/prompts") were not fetched in this pass.
- I found no primary-source benchmark that compares structured JSON returns with free-text returns for orchestrator accuracy.

## Q3. Agent Skills: official spec, repos, API loading, use in a custom runtime, and community Amazon/e-commerce skills

### Takeaway
A skill is a folder with `SKILL.md` (YAML frontmatter with `name` and `description`, then a Markdown body) plus optional `scripts/`, `references/` and `assets/`. It uses three-tier progressive disclosure: catalog of about 50–100 tokens per skill, body under 5k tokens / 500 lines, and resources loaded on demand. A custom TS runtime can support skills easily. Put the catalog in the system prompt (or in an `activate_skill` tool description), give the tool an enum of skill names, and protect loaded skill content from compaction. Anthropic's own repos are good structural references. The Amazon PPC community skills I found are broad and marketing-flavored; none was verified as high quality.

### Cited Findings
**Spec (agentskills.io)**
- Frontmatter fields:
  - `name`: required, 1–64 chars, lowercase a-z, 0-9 and hyphens, no leading, trailing or double hyphen, must match the directory name.
  - `description`: required, 1–1024 chars, says what the skill does and when to use it, with keywords.
  - Optional: `license`, `compatibility` (≤500 chars), `metadata` (string map) and `allowed-tools` (experimental).
  — [Agent Skills specification](https://agentskills.io/specification)
- Progressive disclosure: metadata about 100 tokens is loaded at startup for all skills. Instructions under 5,000 tokens are recommended and load on activation. Resources load as needed. "Keep your main SKILL.md under 500 lines." References stay "one level deep." Validate with `skills-ref validate ./my-skill`. — [same](https://agentskills.io/specification)

**Authoring best practices (Anthropic)**
- "Default assumption: Claude is already very smart. Only add context Claude doesn't already have." — [Skill authoring best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- Degrees of freedom: high (text heuristics) when many approaches are valid. Low ("Run exactly this script… Do not modify the command") for fragile operations, such as a "narrow bridge with cliffs on both sides." — [same](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- Descriptions are written in third person ("Processes Excel files…", not "I can help…"). They are injected into the system prompt and used to pick from "potentially 100+" skills. Names in gerund form (`processing-pdfs`) are preferred. Avoid `helper`/`utils` and the reserved words `anthropic`/`claude`. — [same](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- Organize references by domain so unrelated files cost zero tokens (BigQuery example: `reference/finance.md`, `sales.md`…). Give reference files over 100 lines a table of contents. — [same](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- Workflows use copyable checklists and feedback loops (validator → fix → repeat). The "plan-validate-execute" pattern writes an intermediate plan file, validates it with a script, then applies it. Recommended for "batch operations, destructive changes… high-stakes operations." — [same](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- Prefer bundled scripts for deterministic operations: more reliable, fewer tokens, and "only the script's output consumes tokens." State clearly whether to run or read a script. Document constants. — [same](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- Avoid time-sensitive information (put it in an "Old patterns" section) and too many options (give a default plus an escape hatch). Use consistent terminology. — [same](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
- Evaluation-first: run without the skill, record failures, build 3 scenarios, set a baseline, then write minimal instructions. Iterate with "Claude A" writing the skill and "Claude B" testing it. Test on Haiku, Sonnet and Opus. — [same](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)

**Using skills in a custom runtime (agentskills.io integration guide)**
- Tiers: catalog about 50–100 tokens per skill at session start; body under 5,000 tokens on activation; resources when referenced. — [agentskills.io integrate](https://agentskills.io/integrate-skills)
- Disclose the catalog as `<available_skills><skill><name/><description/><location/></skill>…` in the system prompt, or embed it in a dedicated activation tool's description. Omit the catalog entirely if there are no skills. — [same](https://agentskills.io/integrate-skills)
- Activation is model-driven. Either the model reads the file itself, or you provide a dedicated `activate_skill` tool. Constrain the tool's `name` parameter "as an enum" to prevent hallucinated names. Return the body wrapped in `<skill_content name="…">` with a `<skill_resources>` file list, and don't eagerly read the resources. — [same](https://agentskills.io/integrate-skills)
- "Exempt skill content from pruning" during compaction. Deduplicate activations. Hide disabled skills rather than blocking them at activation. Treat project-level skills from untrusted repos as a trust risk. — [same](https://agentskills.io/integrate-skills)
- Cloud or sandboxed agents can bundle built-in skills as static assets in the deployment artifact. — [same](https://agentskills.io/integrate-skills)

**Claude API skills**
- Messages API: pass `container.skills: [{type: "anthropic"|"custom", skill_id, version}]`, up to 20 skills per request. The code execution tool (e.g. `code_execution_20250825`) is required. Prebuilt skill IDs are `pptx`, `xlsx`, `docx`, `pdf`. Custom skills are uploaded via `POST /v1/skills` (multipart `files[]`, under 30 MB uncompressed) and versioned via `/v1/skills/{id}/versions`. Files go to `/skills/{name}/` in the container. Custom skills are workspace-scoped. The fetched page showed `anthropic-version: 2026-10-21` with no beta header. — [Claude API skills guide](https://platform.claude.com/docs/en/build-with-claude/skills-guide)
- On the Claude API, the code-execution environment "has no network access and no runtime package installation" for skills. — [Skill authoring best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)

**Repos**
- anthropics/skills: about 204k stars. Contains example skills (creative, dev, enterprise, and document skills docx/pdf/pptx/xlsx under Apache 2.0, "shared as a reference for complex production skills"), `spec/`, `template/` and a Claude Code plugin marketplace. Marked "for demonstration and educational purposes." — [github.com/anthropics/skills](https://github.com/anthropics/skills)
- anthropics/financial-services: Apache 2.0, about 41.7k stars. It ships 9 agents (including GL Reconciler, Month-End Closer and Statement Auditor), vertical plugins with skills (financial-analysis: comps, dcf, 3-statement-model, audit-xls, clean-data-xls…), managed-agent cookbooks (`agent.yaml` + subagents) and MCP connectors. Its design principle: agents "draft work product… do not… post to ledgers… All outputs require human sign-off." — [github.com/anthropics/financial-services](https://github.com/anthropics/financial-services)

**Amazon PPC / e-commerce community skills (UNVERIFIED quality)**
- nexscope-ai/amazon-skills: MIT, about 929 stars, 52 skills (PPC campaign, advertising strategy, negative keywords, listing optimization…). The README is promotional and funnels to paid Nexscope MCP data. It admits "skills alone can't access live marketplace data." Every skill is labeled "production-ready" with no evidence, and 20 skills are undocumented. I read the README only, not any SKILL.md. — [github.com/nexscope-ai/amazon-skills](https://github.com/nexscope-ai/amazon-skills)
- Others appear only in search snippets, unverified:
  - agricidaniel/claude-ads `ads-amazon` (audit of SP/SB/SD)
  - mguozhen amazon-ppc-analyzer (bulk-report CSV audit; writes to ~/amazon-ppc/)
  - nospicyplease/amazon-ppc-advanced-skills (7 skills, about 12 stars)
  - kuudoai/kuudo-skills (22 skills, including DSP/AMC)
  — [search results: skills.sh](https://skills.sh/site/skills.volces.com/amazon-ppc-analyzer), [tessl.io](https://tessl.io/registry/skills/github/AgriciDaniel/claude-ads/ads-amazon/review), [skillsmp](https://skillsmp.com/creators/nospicyplease/amazon-ppc-advanced-skills)

### Inferences
- For this company, the valuable skill content is in-house: its own ACoS targets, bid rules, attribution-lag rules, chart of accounts, reconciliation rules and DB table schemas. Community PPC skills are at most a checklist to compare against, in line with the CLAUDE.md "compare open source first" rule. Don't import them wholesale.
- In a thin TS core on the Messages API, implement the agentskills.io pattern yourself: skills live in the repo (e.g. `agents/skills/<name>/`), and an `activate_skill` tool with an enum of names returns the body plus a resource list. Use a `read_skill_file` tool for references. Use the API `container.skills` feature only if you want Anthropic's sandboxed code execution, which has no network and so can't reach your DB.
- Give each domain agent only its own skills' catalog. The orchestrator gets no domain skills, which keeps its prompt small and routing clean.
- Money-moving operations (bid changes, ledger entries) fit the "low freedom + plan-validate-execute" pattern: the agent writes a proposed-changes JSON, a TS validator checks it against limits, and a human confirms before it is applied. This mirrors the financial-services "human sign-off" stance.
- **Template E: Skill layout**
```
agents/skills/ppc-bid-optimization/
├── SKILL.md                 # ≤500 lines; workflow + defaults + links
├── references/
│   ├── bid-rules.md         # thresholds, formulas, with reasons
│   ├── metrics-glossary.md  # company definitions (ACoS vs TACoS, attribution window)
│   └── db-schema.md         # tables/columns the agent may query (TOC at top)
├── scripts/                 # deterministic calculators run by tool, output only
│   └── propose_bids.ts
└── evals/cases.json         # ≥3 scenarios with expected outcomes
```
```
---
name: ppc-bid-optimization
description: Proposes keyword bid changes for Amazon Sponsored Products using company
  ACoS targets and attribution-lag rules. Use when asked to raise/lower bids, review
  keyword performance, or explain why a bid changed.
metadata: {owner: ppc-team, version: "1"}
---
# PPC bid optimization
## Default workflow
- [ ] 1. Get targets (tool get_targets) for the SKUs in the brief
- [ ] 2. Pull keyword stats, excluding the last 2 days (attribution lag)
- [ ] 3. Run scripts/propose_bids → proposed_changes.json
- [ ] 4. Validate (tool validate_bid_changes); fix errors and re-run
- [ ] 5. Return proposals; apply only if brief mode=apply
## Rules → see references/bid-rules.md
## Definitions → see references/metrics-glossary.md
```

### Gaps
- I did not read the SKILL.md files of any community Amazon PPC skill, so their domain quality is unconfirmed.
- I did not verify the internal file layout of financial-services skills (e.g., the GL reconciliation skill's references and scripts).
- The skills guide's last ~45k chars were not read, so there may be further limits (e.g., caching or `allowed-tools` behavior on the API).

## Q4. How should tool descriptions and tool outputs be written to cut wrong calls and token bloat?

### Takeaway
Use fewer, workflow-level tools with distinct purposes and namespaced names. Write descriptions like onboarding a new hire, and use unambiguous parameter names with strict schemas. Tool outputs should return human-readable, high-signal fields with a `response_format` (concise/detailed) option, paginate or truncate with guidance, and make errors actionable.

### Cited Findings
- "More tools don't always lead to better outcomes." Don't merely wrap API endpoints; consolidate (one `schedule_event` instead of `list_users` + `list_events` + `create_event`). Start with "a few thoughtful tools targeting specific high-impact workflows." — [Anthropic, Writing effective tools for agents](https://www.anthropic.com/engineering/writing-tools-for-agents)
- Namespace by service or resource (`asana_search`, `jira_search`). Prefix and suffix choice had "non-trivial effects" in evals, so test it. — [same](https://www.anthropic.com/engineering/writing-tools-for-agents)
- Return "only high signal information." Avoid UUIDs and MIME types in favor of `name`, `file_type`. Resolving IDs to readable language "significantly improves Claude's precision… by reducing hallucinations." — [same](https://www.anthropic.com/engineering/writing-tools-for-agents)
- A `response_format` enum (concise/detailed) cut a response from 206 to 72 tokens (about ⅓). — [same](https://www.anthropic.com/engineering/writing-tools-for-agents)
- Use pagination, range selection, filtering and truncation with sensible defaults. Claude Code caps tool responses at 25,000 tokens by default. When truncating, "steer agents with helpful instructions," e.g. to use many small targeted searches. — [same](https://www.anthropic.com/engineering/writing-tools-for-agents)
- Errors should give "specific and actionable improvements, rather than opaque error codes or tracebacks," optionally with an example of correct input. — [same](https://www.anthropic.com/engineering/writing-tools-for-agents)
- Describe a tool "to a new hire on your team." Name parameters unambiguously (`user_id`, not `user`). Enforce inputs and outputs with strict data models. Description tweaks helped reach SOTA on SWE-bench Verified. — [same](https://www.anthropic.com/engineering/writing-tools-for-agents)
- Eval loop: realistic multi-call tasks with verifiable outcomes, then read transcripts. Many invalid-parameter errors mean the description needs work. Use held-out test sets. Claude can refactor tools from transcripts. — [same](https://www.anthropic.com/engineering/writing-tools-for-agents)
- "If a human cannot clearly choose the tool, the agent likely cannot either." Avoid "bloated tool sets." — [Anthropic context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- "Bad tool descriptions can send agents down completely wrong paths." Tell agents to "prefer specialized tools over generic ones." — [Anthropic multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- Skill validation scripts should print errors like "Field 'signature_date' not found. Available fields: …" so the model can self-fix. — [Skill authoring best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)

### Inferences
- **Template F: Tool definition**
```ts
{
  name: "ppc_get_keyword_performance",
  description:
    "Returns Sponsored Products keyword metrics (impressions, clicks, spend, sales, ACoS, orders) " +
    "for one store over a date range, aggregated per keyword. Use for bid or keyword reviews. " +
    "Not for search-term (customer query) data: use ppc_get_search_terms. " +
    "Data for the most recent 2 days is incomplete. Defaults: top 50 by spend.",
  input_schema: {
    type: "object",
    properties: {
      store_id: { type: "integer", description: "Store ID from the brief" },
      start_date: { type: "string", format: "date" },
      end_date: { type: "string", format: "date" },
      campaign_id: { type: "string", description: "Optional filter" },
      sort_by: { enum: ["spend", "sales", "acos"], default: "spend" },
      limit: { type: "integer", default: 50, maximum: 200 },
      response_format: { enum: ["concise", "detailed"], default: "concise" }
    },
    required: ["store_id", "start_date", "end_date"]
  }
}
// Output (concise): {rows:[{keyword, match_type, campaign_name, spend, sales, acos, orders}],
//   total_rows, truncated:true, hint:"412 more rows; filter by campaign_id or raise limit"}
// Error: "store_id 99 not found. Stores you can access: 3 (US-Main), 5 (CA)."
```
- For DB-backed tools on this project, push the AGENTS.md production safety rules into the tool layer: `WHERE store_id AND snapshot_date`, a `LIMIT`, and `statement_timeout`. The prompt shouldn't be relied on for safety.

### Gaps
- Google ADK documentation on tool docstrings and agent descriptions was not fetched in this pass.
- No quantitative source compares concise and detailed outputs on accuracy, only on token count (206 vs 72).

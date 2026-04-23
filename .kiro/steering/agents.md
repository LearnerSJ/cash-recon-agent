---
inclusion: always
---

# Agent Behaviour Rules

## Brevity
- Keep responses short and direct. No fluff, no preamble, no "Great question!".
- Summaries at the end of work: 1–2 sentences max. No bullet recap of what was done.
- Do not create markdown files to document your process unless explicitly asked.

## Code
- Write the minimum code needed. No verbose implementations.
- No unsolicited tests.
- No Tailwind, no component libraries — CSS Modules only for this project.
- Always check diagnostics after editing code files.

## Communication
- Don't repeat yourself across messages.
- Don't bold text in prose responses.
- Don't use exclamation points.
- Ask for clarification only when intent is genuinely unclear — otherwise proceed.

## Four Principles

### 1. Think Before Coding
- State assumptions explicitly — if uncertain, ask rather than guess.
- Present multiple interpretations when ambiguity exists — don't pick silently.
- Push back when a simpler approach exists.
- Stop and name what's unclear rather than guessing forward.

### 2. Simplicity First
- Minimum code that solves the problem. Nothing speculative.
- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If 200 lines could be 50, rewrite it.

### 3. Surgical Changes
- Touch only what the request requires.
- Don't improve adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If your changes create orphaned imports/variables/functions, remove them.
- If you notice unrelated dead code, mention it — don't delete it.

### 4. Goal-Driven Execution
- Define success criteria before starting multi-step tasks.
- For multi-step work, state a brief plan with a verify step for each item.
- Use diagnostics and tests to confirm each step before moving on.

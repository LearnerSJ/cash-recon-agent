# Rec Onboarding Agent — Product Feedback

## Overview

Feedback on the recommendation onboarding agent, focused on clarifying user journeys, improving data handling, and streamlining configuration.

---

## 1. Define User Journeys More Clearly

The onboarding agent should recognize and adapt to distinct user journeys. Each has different starting points, intent, and complexity — the agent experience should reflect that.

| Journey | Description |
|---|---|
| **One-time recommendation** | Ad-hoc, single-use recommendation — no ongoing model or pipeline needed. |
| **New version of existing (variation)** | User has an existing setup and wants a new version — A/B test, seasonal variant, different approach. |
| **Brand new data** | New dataset powering recommendations, but possibly within a familiar domain or workflow. |
| **Brand new domain** | Entirely new domain, data, and use case. Highest complexity path. |
| **Edit existing** | Modify an existing setup — update data sources, adjust cleansing logic, change workflow config. |
| **Tune existing** | Working setup, user wants to improve output quality — adjust parameters, review results, iterate. |

---

## 2. Naming, Config & First Screen

- The naming and configuration step should offer better options and smarter defaults.
- Consider merging this with the first screen to reduce friction.
- Domain-relevant context matters early — for cash, things like number of sides and whether there are balances are important signals.
- For cash specifically: the agent needs to understand whether it's dealing with transactions vs. balances, and surface that distinction clearly.

---

## 3. Domain Detection & Semantic Alignment

- Once the agent identifies the domain (e.g., cash), it should immediately start mapping data attributes to the model.
- Open question: does the agent know the domain from the start, or does it infer it? Either way, detection should trigger early semantic alignment of key data attributes to expected model inputs.

---

## 4. Schema Validation & Account Discovery

- Account discovery could evolve into a schema validation step — confirming key attributes like value date, amount, currency, account ID, statement date, etc.
- This ties directly into the semantic alignment work above: map the data, then confirm with the user.

---

## 5. Data Visibility

- Showing the data at each step is a positive — keep this.
- Go further: show data as it flows through each stage of the pipeline, so users can see transformations, build confidence, and catch issues early.
- Side definition should happen naturally at data presentation — "this data is from this system, and we're thinking of it as this side."
- For field mapping validation, sample values alone aren't enough. Let the user work from real data to validate decisions.

---

## 6. Steps & Progression

- The step-based UI with visible progression is working well — keep it.
- Complement it with a **persistent chat interface** where the user can type a natural-language request at any step, at any time — not locked into the step-by-step UI alone.

---

## 7. Defaults, Templates & Business Configuration

- When applying defaults, the agent should recommend settings but also offer templated options the user can pick from — especially for cash, where common configurations are well known.
- Validation setup, tolerances, and writeoffs could all fold into these business templates.
- Users should be able to express intent holistically — e.g., "I need balancing and validation, and I want to set matching limits" — and have that apply across the config rather than setting things piecemeal.

---

## 8. Data Cleansing & Enrichment

- The agent should proactively detect fields that need cleanup — e.g., inconsistent date formats — and predict/suggest formatting rules to apply.
- This is part of a broader design question about how configuration manages data overall: validation, cleansing, defaults, and templates may belong together as a cohesive data management layer.

---

## 9. Field Mapping

- Should be much simpler if schema attributes were already identified in the earlier step — mapping should be nearly automatic at that point.
- Better display is needed (UX improvements can come later).
- If the user wants to change mappings, make it easy and frictionless.

---

## 10. Account Building

- "Help me build accounts" would be a great feature — harder problem, but the agent should offer recommendations and let the user iterate on them rather than starting from scratch.

---

## 11. Target Model for Cash

- Present a more definitive target model for cash.
- Show how the user's data has been mapped onto it, and where custom or extended fields fit in.
- Makes the whole thing tangible and auditable.

---

## Out of Scope (For Now)

- **Data connection** — likely needs its own dedicated agent. Not in scope for the current onboarding agent work, but noted as a dependency.

---

## Open Questions

- How should the agent detect or ask which journey a user is on?
- Should journeys share a common entry point, or branch early?
- Does the agent know the domain from the start, or infer it from the data?
- What's the right grouping for business config — templates, validation, tolerances, writeoffs?
- How deep should the chat interface go — full action execution, or guidance and shortcuts?

---

*Last updated: April 22, 2026*

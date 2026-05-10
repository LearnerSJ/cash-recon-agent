# Reconciliation Onboarding — Review Feedback Backlog

Captured from demo/review session. Items ordered by step number.

---

## 1. [Step 0] Rec Type Mismatch Warning

**Priority**: High  
**Type**: Feature  

When the agent identifies the reconciliation type during processing, compare it against the user's selection from the previous screen (before Step 0). If there is a mismatch, raise a warning and present four options for the user to confirm/correct. If they match, proceed silently — no user input needed.

**Acceptance criteria**:
- Agent-detected rec type is compared to user-selected rec type
- On mismatch: warning banner + 4-option selector shown to user
- On match: no interruption, pipeline continues

---

## 2. [Steps 1+2] Combine File Ingestion and Format Detection

**Priority**: Medium  
**Type**: Refactor / UX  

Steps 1 (File Ingestion) and 2 (Format Detection) should be merged into a single combined step. Suggested name: "File Ingestion & Format Detection" or similar.

**Acceptance criteria**:
- Single step replaces current Steps 1 and 2 in the UI
- Pipeline logic still executes both phases internally
- Step numbering updated across the application

---

## 3. [Step 5] Move Selectiveness Assignment to File Upload Page

**Priority**: Medium  
**Type**: UX Relocation  

When the user uploads both files (ledger + bank), the selectiveness/sidedness assignment should happen on the same page as the file upload rather than as a separate step.

**Acceptance criteria**:
- Selectiveness assignment UI appears on the file upload page when both files are present
- Removed as a standalone step in that flow
- Still available as a separate step for single-file uploads

---

## 4. [Step 7] Transactions and Message Sequence Blocks Misaligned

**Priority**: High  
**Type**: Bug / CSS  

The transactions block and message sequence block beneath it are visually misaligned in the Step 7 validation/properties view.

**Acceptance criteria**:
- Both blocks align properly (left edges, spacing, widths)
- Consistent with the rest of the panel layout

---

## 5. [Step 7] Dropdown Values Incomplete or Incorrect

**Priority**: High  
**Type**: Bug / Data  

Verify that all property dropdowns in Step 7 show the appropriate values. Currently unclear if all expected options are present.

**Acceptance criteria**:
- Each dropdown contains the full set of valid options per the rec type visibility matrix
- No missing or extraneous values
- Regulatory flags, golden source, tolerance types all correct

---

## 6. [Step 8] Obvious Field Matches Not Selected / Low Confidence

**Priority**: High  
**Type**: Bug / Logic  

In field mapping (Step 8), obvious matches are not being selected. Example: `ElctrncSeqNb` exists on both sides but is not matched on the RHS. Confidence values are low for what should be clear matches.

**Acceptance criteria**:
- Exact name matches (case-insensitive) should produce high confidence (>= 0.95)
- Fields with identical names on both sides should be auto-matched
- Confidence scoring logic reviewed for string similarity edge cases

---

## 7. Agent Confidence Display Shows No Values

**Priority**: High  
**Type**: Bug / UI  

The Agent Confidence indicator (above the audit pack in the left sidebar) is not displaying any values. It should show per-step or overall confidence scores.

**Acceptance criteria**:
- Confidence values render for each completed step
- Overall confidence aggregation displays correctly
- Data source verified (pipeline state → UI binding)

---

## Summary

| # | Step | Issue | Type | Priority |
|---|------|-------|------|----------|
| 1 | 0 | Rec type mismatch warning | Feature | High |
| 2 | 1+2 | Combine into single step | Refactor | Medium |
| 3 | 5 | Move to upload page | UX | Medium |
| 4 | 7 | Layout misalignment | Bug | High |
| 5 | 7 | Dropdown values | Bug | High |
| 6 | 8 | Field matching confidence | Bug | High |
| 7 | — | Agent confidence display | Bug | High |

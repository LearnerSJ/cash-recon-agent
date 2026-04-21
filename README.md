# Cash Recon Agent

An agentic AI prototype for cash reconciliation onboarding. Simulates a full 11-step configuration pipeline where an AI agent processes uploaded bank and ledger files, makes decisions at each step, and pauses for human review at critical gates before activating a reconciliation configuration.

---

## What it does

A user uploads a ledger file and a bank statement. The agent runs them through an 11-step onboarding pipeline:

| Step | Name | Type |
|------|------|------|
| 1 | File Ingestion | Auto |
| 2 | Format Detection | Auto |
| 3 | Schema Profiling | Auto |
| 4 | Account Discovery | HITL gate |
| 5 | Selectiveness Assignment | HITL gate |
| 6 | Apply Defaults | Auto |
| 7 | Validation Setup | HITL gate |
| 8 | Field Mapping | HITL gate |
| 9 | Tolerances & Write-offs | HITL gate |
| 10 | Apply Validations | HITL gate |
| 11 | Test & Activate | HITL gate |

At each HITL (Human-in-the-Loop) gate the pipeline pauses, shows the agent's recommendation with evidence, and requires the user to confirm, edit, or amend before continuing. At Step 11 the user can activate the configuration, amend any previous step, or abandon the pipeline entirely.

---

## Tech stack

- **Frontend** — React 18 + Vite, CSS Modules, React Router
- **Backend** — Express mock server (`tsx`), in-memory pipeline state
- **File parsing** — Native parsers for CSV, pipe-delimited, TSV, MT940, BAI2, CAMT053 (XML), JSONL, and fixed-width `.txt`
- **No component library** — all UI is hand-rolled with CSS Modules

---

## Supported file formats

| Format | Extension | Notes |
|--------|-----------|-------|
| CSV | `.csv` | Comma, pipe, or semicolon delimited — auto-detected |
| TSV | `.tsv` | Tab-delimited |
| Fixed-width | `.txt` | Pattern-based boundary detection (no header row) |
| MT940 | `.mt940` | SWIFT bank statement |
| BAI2 | `.bai2` | US bank statement format |
| CAMT.053 | `.xml` | ISO 20022 XML bank statement |
| JSONL | `.jsonl` | One JSON object per line |
| Excel | `.xlsx` | Via schema inference |

---

## Getting started

### Prerequisites

- Node.js 18+
- npm

### Install

```bash
npm install
```

### Run

Start the mock backend (port 3000) and the Vite dev server (port 5174) in separate terminals:

```bash
# Terminal 1 — backend
npm run server

# Terminal 2 — frontend
npm run dev
```

Open [http://localhost:5174](http://localhost:5174).

---

## Usage

1. From the dashboard click **New Configuration**
2. Enter a configuration name and upload both a ledger file and a bank statement file
3. The agent runs the pipeline automatically, pausing at each HITL gate
4. Review the agent's recommendation at each gate, edit if needed, and confirm
5. At Step 11 review the full configuration summary and activate

### Sample files

Sample 50,000-row test files are available in `cash_recon_statements_50k/` (excluded from git by default):

```
ledger_statement_50k_comma.csv
bank_statement_50k_comma.csv
ledger_statement_50k_pipe.csv
bank_statement_50k_pipe.csv
ledger_statement_50k_fixedwidth.txt
bank_statement_50k_fixedwidth.txt
ledger_statement_50k.mt940
bank_statement_50k.mt940
ledger_statement_50k_camt053.xml
bank_statement_50k_camt053.xml
```

---

## Project structure

```
src/
├── api/              # API client (client.js) and route types
├── components/
│   ├── agent/        # HITL panels, step sidebar, activity feed, progress bar
│   └── dashboard/    # Dashboard card
├── context/          # AgentOnboardingContext, AgentPersonaContext
├── data/             # Mock config
├── engine/           # Gate evaluator, orchestrator, state machine
├── layouts/          # AgentLayout
├── pages/
│   ├── AgentContract/    # Step 0 — name the configuration
│   ├── AgentFileInput/   # File upload
│   ├── AgentIntent/      # Intent selection
│   ├── AgentProgress/    # Main pipeline view (Steps 1–11)
│   └── Dashboard/        # Home screen
├── services/         # Bedrock client, HITL gateway, audit logger
├── mock-server.ts    # Express mock backend — full pipeline simulation
└── main.jsx          # App entry point
```

---

## Key features

- **Dual file upload** — ledger and bank files uploaded together; agent classifies each by filename and content
- **Real schema extraction** — actual column names, types, and sample values parsed from uploaded files
- **Dynamic confidence gauge** — sidebar gauge updates as each step completes, averaged across format confidence, schema completeness, cardinality, and mapping confidence
- **HITL gates** — pipeline pauses at steps 4, 5, 7, 8, 9, 10, 11 for human review
- **Amend & abandon** — at Step 11 the user can rewind to any previous step or abandon the pipeline with a mandatory reason
- **Audit pack** — full audit trail of every agent action and human decision, accessible via the sidebar
- **Cash vs non-cash** — agent classifies files and selects the appropriate configuration template (cash or non-cash)

---

## Notes

- The backend is a mock server — all pipeline state is in-memory and resets on restart
- No database, no cloud services, no authentication
- Built as a proof-of-concept prototype for demonstrating agentic AI UX patterns in financial operations

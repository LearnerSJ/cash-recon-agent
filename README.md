# 🏦 Cash Recon Agent

> An agentic AI prototype for cash reconciliation onboarding — built to demonstrate how AI agents can automate complex financial configuration workflows with human oversight at every critical decision point.

![Pipeline](https://img.shields.io/badge/pipeline-11%20steps-blue)
![Stack](https://img.shields.io/badge/stack-React%2018%20%2B%20Express-61dafb)
![Formats](https://img.shields.io/badge/file%20formats-8%20supported-green)
![Status](https://img.shields.io/badge/status-prototype-orange)

---

## ✨ Overview

A user uploads a **ledger file** and a **bank statement**. An AI agent runs them through an 11-step onboarding pipeline — parsing schemas, discovering account keys, mapping fields, and configuring validation rules — pausing at each critical step for a human to review and confirm before the configuration is activated.

```
Upload Files → Agent Runs → HITL Gate → Agent Runs → HITL Gate → ... → Activate
```

---

## 🔄 Pipeline Steps

| # | Step | Mode | Description |
|---|------|------|-------------|
| 1 | File Ingestion | 🤖 Auto | Validates integrity, computes checksum, assigns ingestion ID |
| 2 | Format Detection | 🤖 Auto | Detects file format and encoding with confidence scoring |
| 3 | Schema Profiling | 🤖 Auto | Extracts columns, types, row counts, and sample values |
| 4 | Account Discovery | 👤 HITL | Agent selects primary account key — human confirms |
| 5 | Selectiveness Assignment | 👤 HITL | Agent assigns ledger/bank feed roles — human confirms |
| 6 | Apply Defaults | 🤖 Auto | Loads configuration template based on asset class |
| 7 | Validation Setup | 👤 HITL | Agent enables applicable rules — human can edit |
| 8 | Field Mapping | 👤 HITL | Agent maps ledger ↔ bank columns — human confirms pairings |
| 9 | Tolerances & Write-offs | 👤 HITL | Business Analyst sets amount/date tolerance policy |
| 10 | Apply Validations | 👤 HITL | Final validation configuration review |
| 11 | Test & Activate | 👤 HITL | Dry run + full config summary — human activates |

> At Step 11 the user can also **amend** any previous step or **abandon** the pipeline entirely.

---

## 🛠 Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | React 18, Vite, React Router |
| Styling | CSS Modules (no component library) |
| Backend | Express + tsx (mock server, in-memory state) |
| File parsing | Native parsers — no external XML/CSV libraries for core formats |

---

## 📁 Supported File Formats

| Format | Extension | Detection Method |
|--------|-----------|-----------------|
| CSV (comma / pipe / semicolon) | `.csv` | Auto-detects delimiter |
| TSV | `.tsv` | Tab-delimited |
| Fixed-width | `.txt` | Pattern-based boundary detection |
| MT940 | `.mt940` | SWIFT tag markers (`:20:`, `:61:`) |
| BAI2 | `.bai2` | Record code prefix (`01,`) |
| CAMT.053 | `.xml` | ISO 20022 namespace detection |
| JSONL | `.jsonl` | One JSON object per line |
| Excel | `.xlsx` | Schema inference |

---

## 🚀 Getting Started

### Prerequisites

- Node.js 18+
- npm

### Install

```bash
npm install
```

### Run

Open two terminals:

```bash
# Terminal 1 — mock backend (port 3000)
npm run server

# Terminal 2 — frontend (port 5174)
npm run dev
```

Then open [http://localhost:5174](http://localhost:5174)

---

## 📖 Usage

1. Click **New Configuration** on the dashboard
2. Enter a configuration name
3. Upload a **ledger file** and a **bank statement** together
4. Watch the agent run through Steps 1–3 automatically
5. At each HITL gate — review the agent's recommendation, edit if needed, confirm
6. At Step 11 — review the full configuration summary and click **Activate**

---

## 🗂 Project Structure

```
src/
├── api/
│   └── client.js              # API client — all backend calls
├── components/
│   ├── agent/
│   │   ├── AgentActivityFeed/ # Live audit log feed
│   │   ├── AgentToggle/       # Agent on/off toggle
│   │   ├── FieldEvidenceTable/# Schema column evidence table
│   │   ├── HITLReviewPanel/   # Step-specific HITL review UI
│   │   ├── HITLRModal/        # Gate A blocking modal
│   │   ├── ProgressBar/       # Pipeline progress bar
│   │   ├── StepSidebar/       # Left sidebar with steps + confidence gauge
│   │   └── TierBadge/         # AUTO / HITL badge
│   └── dashboard/
│       └── DashboardCard/     # Stats card
├── context/
│   ├── AgentOnboardingContext.jsx
│   └── AgentPersonaContext.jsx
├── pages/
│   ├── AgentContract/         # Step 0 — name the configuration
│   ├── AgentFileInput/        # File upload page
│   ├── AgentIntent/           # Intent selection
│   ├── AgentProgress/         # Main pipeline view (Steps 1–11)
│   └── Dashboard/             # Home screen
├── engine/                    # Gate evaluator, orchestrator, state machine
├── services/                  # Bedrock client, HITL gateway, audit logger
├── mock-server.ts             # Express mock backend — full pipeline simulation
└── main.jsx                   # App entry point
```

---

## ⭐ Key Features

### 🤖 Agentic Pipeline
The agent runs autonomously through automated steps and pauses only when human judgment is required — mimicking how a real AI agent would operate in a production reconciliation system.

### 📊 Real Schema Extraction
Actual column names, inferred types, and sample values are extracted from every uploaded file — not mocked. The agent's recommendations in Steps 4, 5, and 8 are derived from the real data.

### 👤 Human-in-the-Loop Gates
Seven HITL gates across the pipeline. Each shows the agent's recommendation with supporting evidence, confidence score, and editable fields. The user must explicitly confirm before the pipeline continues.

### 🔁 Amend & Abandon
At Step 11, if the user isn't satisfied, they can rewind to any step (4–10) to change a decision, or abandon the pipeline entirely with a mandatory reason logged to the audit trail.

### 📈 Dynamic Confidence Gauge
The sidebar gauge updates in real time as steps complete — averaged across format confidence, schema completeness, cardinality score, selectiveness confidence, and field mapping confidence.

### 🗒 Audit Pack
Every agent action and human decision is logged with timestamps. The full audit trail is accessible via the **Audit Pack** button in the sidebar.

### 💵 Cash vs Non-Cash
The agent classifies each file as cash or non-cash based on format, filename, column names, and content markers. The appropriate configuration template is selected automatically.

---

## 📋 Sample Test Files

50,000-row test files are available in `cash_recon_statements_50k/` (excluded from git):

```
ledger_statement_50k_comma.csv      bank_statement_50k_comma.csv
ledger_statement_50k_pipe.csv       bank_statement_50k_pipe.csv
ledger_statement_50k_fixedwidth.txt bank_statement_50k_fixedwidth.txt
ledger_statement_50k.mt940          bank_statement_50k.mt940
ledger_statement_50k_camt053.xml    bank_statement_50k_camt053.xml
ledger_statement_50k.bai2           bank_statement_50k.bai2
ledger_statement_50k.jsonl          bank_statement_50k.jsonl
```

---

## ⚠️ Notes

- **Prototype only** — backend state is in-memory and resets on server restart
- **No auth, no database, no cloud** — everything runs locally
- **Mock AI** — agent decisions are deterministic heuristics, not live LLM calls
- Built to demonstrate agentic AI UX patterns for financial operations workflows

---

## 📄 Licence

MIT

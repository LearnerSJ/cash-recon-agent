# AI Onboarding — Reconciliation Type Library

**Initiative owner**: Robin Hasson
**Working with**: Sullabh Jhamb (delivery)
**Priority**: P1 — AI Onboarding
**Last updated**: 2026-05-03
**Source**: `context-documents/reconciliation-types.md` — client-validated catalogue across ~30 client organisations

---

## Purpose

This document defines the library of reconciliation types that will power the agent-assisted onboarding flow in Air. Each type is a pre-loaded configuration recipe: the agent uses it to auto-fill as much of the Air Onboarding Wizard as possible, then prompts the user only for decisions that are risk-critical, policy-specific, or genuinely ambiguous.

The library covers only the two modules Air currently ships:
- **Air Cash** — cash and balance reconciliation (MT940/MT950/MT942, CAMT.052/053, BAI2, Aurora/Corona Transformer)
- **Air Data** — generic structured data reconciliation (any two datasets; used for securities, payments, treasury, GL, reference data, inter-system)

Types that require the **DPC module** (Digital Payments Clearing — a separate product surface) are listed in the taxonomy for completeness but are out of scope for the onboarding agent at this stage.

---

## Type Taxonomy

### Air Cash Module — 7 Types

Air Cash types require **both** transaction-level matching **and** balance proof. If only one is needed, use Air Data.

| ID | Type | Use Case | Key Formats |
|----|------|----------|-------------|
| C1 | Nostro Cash | Internal book vs correspondent bank statement | MT940, MT950, camt.053 |
| C2 | Client Cash (Retail / Wealth) | Per-client cash balances vs payments platform | T24/core banking vs CSV |
| C3 | Cash Internal / Suspense | Internal suspense, clearing, or control accounts (Air Cash when balance proof needed; Air Data when transaction-only) | Internal GL extracts |
| C5 | PSP / E-Money Safeguarding | Client funds in segregated accounts (regulatory) | MT940, bank API, multi-currency |
| C6 | BACS / Faster Payments / ACH | Batch payment submissions vs bank clearing confirmations + settlement totals | BACS scheme files, bank clearing files |
| C7 | Intraday Cash | Real-time position monitoring within the business day | MT942, camt.052 |
| C8 | Retirement Plan / BAI2 | Bank account activity vs recordkeeping system | BAI2, FPRS recordkeeping |

### Air Data Module — 23 Types

> C4 (Bank Account Balance) is listed under Air Data because it is a balance-only comparison with no transaction matching. C3 (Cash Internal / Suspense) also falls to Air Data when the client does not require balance proof alongside transaction matching.

Grouped by domain:

**Cash (balance-only)**

| ID | Type | Use Case | Key Formats |
|----|------|----------|-------------|
| C4 | Bank Account Balance | Balance-only check — no transaction-level matching (redirect to C1 if both needed) | MT940, BAI2, CSV |

**Treasury & FX**

| ID | Type | Use Case | Key Formats |
|----|------|----------|-------------|
| D1 | FX Trade Confirmations | Deal bookings vs counterparty confirmations | Internal deal system vs MT300 |
| D2 | FX Forward Open Position | Live forward book vs counterparty flat files | Internal FDR/MCH vs SFTP counterparty files |
| D3 | FX Settlement | FX trade activity vs settlement / confirmation records | Internal FX system vs DCIP / settlement system |
| D4 | Money Market Confirmations | MM deal bookings vs counterparty confirmations | Internal system vs MT320, MT330, MT340 |
| D5 | Payment Message Matching | Payment instructions vs acknowledgements and confirms | SWIFT MT103/MT202 vs TRN acks |

**Securities**

| ID | Type | Use Case | Key Formats |
|----|------|----------|-------------|
| D6 | Securities Custody (Positions) | Internal holdings vs custodian position statement | Internal/Calypso vs MT535, semt.002 |
| D7 | Securities Transactions | Settlement instructions vs custodian confirmations | Internal OMS vs MT537, semt.017 |
| D8 | Exchange-Traded Derivatives (ETD) | Fund accounting vs broker daily statements | Fund system vs broker CSV (multi-broker) |
| D9 | Fixed Income / Bonds | Bond positions and coupon schedules vs custodian | Portfolio system vs MT535 / custodian files |
| D10 | Fund Position / Transfer Agent (TA Rec) | Fund manager positions vs transfer agent records | Internal fund system vs TA platform |
| D11 | NAV Reconciliation | Fund administrator NAV vs fund manager NAV | Fund admin report vs internal portfolio system |
| D12 | OTC Derivatives | OTC trade records vs counterparty / trade repository | Calypso/Murex vs FpML (bilateral, EU TRs) / DTCC Harmonized XML/CSV (North America) |
| D13 | CSDR Settlement Penalties | Daily PENA messages vs monthly sub-custodian statements | MT537 PENA vs Clearstream/Euroclear monthly |
| D14 | ADR Position | ADR issuer position file vs transfer agent | Citi ADR file vs ComputerShare |
| D15 | Prime Brokerage — PB Depot | Internal book vs prime broker position statements | ADP vs BONY, DTC, Clearstream |
| D16 | Stock Record / Depository Balancing | Book of record vs depository / clearing system | ADP/IMPACT vs DTC/CDS/Euroclear |
| D17 | Portfolio Cash Flows | Expected corporate actions / income vs actual cash received | Portfolio system vs custodian income records |

**GL & Inter-system**

| ID | Type | Use Case | Key Formats |
|----|------|----------|-------------|
| D18 | Balance Sheet Substantiation / GL | GL balances vs sub-system or source system balances | Oracle/SAP GL vs Calypso, Proxima, sub-ledgers |
| D19 | Accounts Payable / Vendor Payments | AP records vs bank / GL postings | Oracle GL vs Finacle / bank files |
| D20 | Amortization | Amortization schedules vs actual GL postings | Oracle GL vs schedule extract |
| D21 | Loan Balance / Transactions | Loan system balances and transactions vs GL | Finacle/FinnOne vs Oracle GL |
| D22 | Intercompany / Intersystem | Two internal systems — data consistency | Any two internal structured datasets |

**Reference Data & Specialist**

| ID | Type | Use Case | Key Formats |
|----|------|----------|-------------|
| D23 | Interest Rate Reference Data | Finance golden source rates vs internal tool | Finance XLS vs internal CSV |
| D24 | CDR / Reference Data Identifiers | Entity codes in source system vs central data repository | Source system extract vs CDR |
| D25 | MiFID 2 Transaction Reporting | Trade reports submitted to ARM vs internal OMS records | OMS/EMS vs ARM submission acks |
| D26 | Commodity / Energy Trading | ETRM instrument data vs external market data | OpenLink Endur vs Swaps Monitor / Odyssey |
| D27 | FinTech / Super-App Transactions | High-volume event-level transactions vs GL | Snowflake / event platform vs Oracle PSGL |
| D28 | Invoice / AP 3-Way Matching | Supplier invoices vs purchase orders vs goods receipt | Oracle AP vs PO + GR records |
| D29 | Sanctions Reconciliation | Payment records vs sanctions screening system | CAMT payment files vs screening output |

### DPC Module — Out of Scope for AI Onboarding (v1)

These types require the Digital Payments Clearing module and are not configurable through the standard Air Onboarding Wizard:

| Type | Client examples |
|------|----------------|
| Credit Card Scheme Settlement | ENBD (Way4/CMS vs VISA/MC), GoCardless |
| Debit Card / POS Scheme Settlement | ENBD Egypt, Nationwide |
| Payment Scheme Settlement (multi-scheme) | Nationwide, KNET, Worldline |
| ATM Cash Balancing | KNET, DBS, ENBD |
| Digital Payments Clearing (DPC) | Worldline, DBS, Nationwide |

---

## How to Read the Configuration Tables

Each type below has a properties table covering all five stages of the Air Onboarding Wizard:

1. **Upload** — sides, feeds, file types, session type, routing
2. **Shape** — field normalisation, custom fields, data types
3. **Map** — field mappings between sides, summaries
4. **Match** — matching strategy, stages, tolerances
5. **Properties** — write-offs, approvals, case workflow

| Column | Meaning |
|--------|---------|
| **Agent auto-fills** | Determinable from file analysis, format knowledge, or domain defaults — no user input needed unless the agent's inference is wrong |
| **User confirms** | Must come from the user: risk-critical (tolerance thresholds, regulatory flags), policy-specific (sign-off rules, write-off limits), or genuinely ambiguous between organisations |

---

## Format Migration Note

> **ISO 20022 transition:** SWIFT deprecated MT category messages for cross-border interbank use in November 2025. However, MT940/MT950 for **bank-to-corporate statement delivery** has an extended coexistence period — banks can continue sending MT9xx via FIN through at least **November 2027**. The agent must detect both MT9xx and camt.05x formats. Clients migrating to ISO 20022 may have a mix of formats across correspondent banks.
>
> For securities messages (MT535, MT537), ISO 20022 equivalents (semt.002, semt.017) are increasingly adopted but legacy MT formats remain in active use. The agent should support both.
>
> **T+1 / T+0 readiness:** Rolling session types with intraday loading already support compressed settlement cycles. The library's matching strategies accommodate T+1 (US equities since May 2024) and T+0 (money markets) alongside T+2 (EU equities).

## Cash Types — Configuration Properties

> **Air Cash module rule:** A reconciliation belongs in Air Cash only when it requires **both** transaction-level matching **and** balance proof working together. If the use case involves only transaction matching (no balance proof) or only balance comparison (no transaction detail), Air Data is sufficient and simpler. The agent should validate this at onboarding: if either leg is missing, recommend Air Data instead.

---

### C1 — Nostro Cash

**Module**: Air Cash
**Description**: Reconciliation of internal payment records (core banking system) vs correspondent bank account statements. The primary use case for which Air Cash was built. Clients include retail banks, investment banks, and treasury operations with multiple correspondent relationships.
**Session type**: Rolling (timing differences — value dating, same-day credits — are routine)
**Data sources**: Internal: T24 (Temenos), Finacle, Oracle core banking — file extract or API | External: SWIFT MT940, MT950, ISO 20022 camt.053 — via SWIFT network, SFTP, or S3
**Volume range**: Hundreds to 20,000+ transactions/day per account (see: ENBD, GFH)
**Cash proof**: Required — balance difference must be explained by net unmatched + adjustments = 0

| Stage | Agent auto-fills | User confirms |
|-------|-----------------|---------------|
| **Upload** | Detect MT940/MT950/camt.053 format; detect internal core banking extract format (T24, Finacle, Oracle CSV/XML); infer 2 sides (internal book + bank statement); recommend Rolling session; detect IBAN as routing key; detect currency | Confirm list of IBANs/correspondent accounts; confirm accounting convention (double-entry vs mirrored) — detectable from signs but must confirm; confirm SLA time (e.g. 11am daily) |
| **Shape** | Extract standard MT940 fields: value date, booking date, amount, reference, narrative, transaction type code; normalise date formats; detect debit/credit sign convention; detect FX rounding patterns | Confirm reference extraction logic from narrative field (chars 6–20, first 16 chars, etc. — organisation-specific); confirm any non-standard T24/Finacle fields to preserve |
| **Map** | Auto-map: Value Date ↔ Value Date, Amount ↔ Amount, Reference ↔ Reference; suggest narrative/description as summary display | Confirm reference field mapping between sides (bank statement reference format vs internal booking reference — often the hardest step) |
| **Match** | Apply default Cash strategy based on detected convention: Stage 1 (1:1 exact: Value Date + Reference + Amount, sum = 0); Stage 2 (n:m same-day: Value Date + Reference, sum = 0); Stage 3 (AI suggestions: Reference only, amount diff ≤ threshold, date ≤ 2 days) | Confirm amount tolerance for write-offs (FX rounding tolerances common); confirm date tolerance for suggestions (±1 or ±2 days); confirm strategy variant if detection ambiguous |
| **Properties** | Enable write-offs (standard); enable cash proof / balance validation; set standard case fields | Set write-off threshold amount and %; confirm whether sign-off is required; set approver roles; confirm intraday proofing requirement (if applicable) |

---

### C2 — Client Cash (Retail / Wealth)

**Module**: Air Cash
**Description**: Per-client cash balance and transaction reconciliation across large client populations — reconciling a core banking system (e.g. T24) against a payments processing platform or custodian at the individual account level. Volume in tens of thousands of client accounts. Includes month-end client statement generation.
**Session type**: Rolling (daily), plus Snapshot for month-end
**Data sources**: Internal: T24 or equivalent core banking | External: payments platform / custodian (CSV/proprietary)
**Volume range**: 50,000+ client accounts (see: Sarwa Digital Wealth — 50k retail investors, AED only)
**Cash proof**: Per-client cash proof. Zero tolerance (single currency at Sarwa).

| Stage | Agent auto-fills | User confirms |
|-------|-----------------|---------------|
| **Upload** | Detect core banking format and payments platform format; detect client ID / account ID as routing key for per-client reconciliation; recommend Rolling session with Snapshot at month-end; detect currency | Confirm client account scope; confirm single vs multi-currency; confirm whether one config covers all clients or sub-grouped; confirm month-end PDF statement requirement |
| **Shape** | Extract client ID, account ID, transaction reference, amount, date, transaction type (deposits, withdrawals, fees, dividends, interest, investment purchase/redemption cash leg); normalise formats | Confirm transaction type codes mapping between systems (T24 type codes vs payments platform type codes often differ); confirm how investment cash legs are classified |
| **Map** | Map client ID ↔ client ID; amount ↔ amount; date ↔ date; transaction reference ↔ transaction reference | Confirm reference field mapping; confirm how client IDs align across systems |
| **Match** | Stage 1: exact on client ID + transaction ref + amount + date; Stage 2: client ID + amount + date (reference tolerance); Stage 3: suggestions by client + date range | Confirm zero tolerance policy; confirm whether partial matches (split transactions) should be suggested |
| **Properties** | Enable per-client cash proof; enable write-offs | Set write-off limit (often zero for client money); confirm month-end statement generation requirement; confirm sign-off requirement; set regulatory flags if applicable |

---

### C3 — Cash Internal / Suspense

**Module**: Air Cash when both transaction matching and balance proof are required; **Air Data** when transaction matching alone is sufficient (no balance proof needed)
**Description**: Reconciliation of internal suspense, clearing, or control accounts — matching postings across internal ledger systems or between front-office and back-office. Both sides are internal. Common across large banks with many intermediate accounts. The agent must determine upfront whether the client needs balance-level substantiation (→ Air Cash) or just transaction clearing (→ Air Data), as this drives module selection.
**Session type**: Rolling (daily) or Snapshot (period-end) depending on account type
**Data sources**: Both sides internal: Core banking GL, T24, Oracle GL, Finacle
**Cash proof**: When Air Cash: typically zero tolerance balance proof. When Air Data: not applicable — transaction matching only.

| Stage | Agent auto-fills | User confirms |
|-------|-----------------|---------------|
| **Upload** | Detect both sides as internal structured data; detect account code as routing key; detect whether balance data is present in the file (if yes, likely Air Cash; if no, likely Air Data); recommend session type from date pattern | **Must confirm:** does this account require balance proof alongside transaction matching? If yes → Air Cash. If transaction clearing only (no balance proof) → Air Data. This is the module-selection decision. Also confirm account scope and session frequency |
| **Shape** | Extract amount, value date, internal reference, account code, transaction type; normalise formats | Confirm reference field logic (suspense account references are often internal codes — not self-describing) |
| **Map** | Map amount ↔ amount, date ↔ date; flag reference mismatch for user review | Confirm reference field mapping between sides |
| **Match** | Stage 1: exact on account code + reference + amount + date; Stage 2: date-tolerant sum; Stage 3: suggestions | Confirm tolerance (usually zero); confirm date tolerance for timing differences |
| **Properties** | Standard case fields | Confirm sign-off requirement; confirm write-off policy |

---

### C4 — Bank Account Balance

**Module**: **Air Data** — this is a balance-only comparison with no transaction-level matching, so it does not require Air Cash. If the client later needs transaction matching alongside the balance check, redirect to C1 (Nostro Cash) which provides both.
**Description**: A simpler balance-only check confirming that internal system balances agree with bank-reported balances — without full transaction-level matching. Common where the client needs proof that account positions agree, but transaction-level detail is managed elsewhere or not required.
**Session type**: Snapshot (daily or period-end)
**Data sources**: Internal: internal ledger or treasury system | External: bank statements (MT940, BAI2, CSV) — balance fields only
**Client examples**: Perpetual (bank account balance rec as standalone requirement), Fidelity (omnibus bank account balance vs recordkeeping system)

| Stage | Agent auto-fills | User confirms |
|-------|-----------------|---------------|
| **Upload** | Detect MT940/BAI2/CSV format; infer 2 sides; recommend Snapshot session; detect account number and currency as routing key | Confirm accounts in scope; **key question:** does the client also need transaction-level matching? If yes → redirect to C1 Nostro Cash (Air Cash). If balance-only → proceed with C4 (Air Data) |
| **Shape** | Extract closing balance, opening balance, account identifier, currency, date | Confirm which balance types to reconcile (closing only vs opening + closing + intraday) |
| **Map** | Map closing balance ↔ closing balance; date ↔ date; account ↔ account | Confirm balance field alignment between systems |
| **Match** | Stage 1: exact on account + balance + date; Stage 2: balance tolerance | Confirm tolerance threshold (zero or agreed amount) |
| **Properties** | Standard case fields; enable balance comparison | Set tolerance; confirm sign-off requirement |

---

### C5 — PSP / E-Money Safeguarding

**Module**: Air Cash
**Description**: Reconciliation of client funds held in safeguarding (segregation) accounts at partner banks vs internal payment processing records. A regulatory requirement for e-money institutions and payment service providers. Multiple currencies and multiple payment schemes may be covered by a single configuration.
**Session type**: Rolling
**Data sources**: Internal: PSP ledger / payment processing platform | External: safeguarding bank statement (MT940, bank API)
**Client examples**: GoCardless — 8 payment schemes, 7 currencies (GBP, EUR, SEK, DKK, USD, AUD, NZD, CAD), safeguarding + settlement accounts
**Cash proof**: Per currency per safeguarding account. Regulatory risk flag for shortfalls.

| Stage | Agent auto-fills | User confirms |
|-------|-----------------|---------------|
| **Upload** | Detect MT940/bank API format; detect PSP platform format; detect currency as routing key for per-currency sub-recs; detect payment scheme field; recommend Rolling session | Confirm safeguarding account scope; confirm currencies in scope; confirm payment schemes in scope (BACS, SEPA, FPS, BECS, ACH, Autogiro, Betalingsservice — each may have different settlement timing) |
| **Shape** | Extract account reference, currency, amount, settlement date, payment scheme; normalise currency codes and date formats | Confirm payment scheme code mapping between PSP internal codes and bank statement scheme references |
| **Map** | Map account ref ↔ account ref; amount ↔ amount; currency ↔ currency; scheme ↔ scheme | Confirm reference field alignment; confirm how multi-scheme transactions are distinguished |
| **Match** | Stage 1: exact on account ref + currency + amount + date + scheme; Stage 2: account + currency + amount (date tolerance for scheme settlement lag); Stage 3: suggestions | Confirm scheme-specific tolerance (BACS: T+2 timing diff; FPS: same-day; SEPA DD: T+2); confirm whether cross-scheme netting is permitted |
| **Properties** | Enable cash proof per currency; enable regulatory flags | Set regulatory safeguarding flag; set shortfall alert threshold; confirm sign-off requirement; set escalation rules for shortfalls |

---

### C6 — BACS / Faster Payments / ACH

**Module**: Air Cash (non-DPC variant — for internal ledger vs bank clearing; DPC module covers scheme-level settlement netting)
**Description**: Reconciliation of batch payment submissions (BACS direct debit/credit) vs bank clearing confirmation files vs internal payments ledger — covering the full lifecycle from instruction to settlement. Requires both transaction-level matching (individual items) and balance proof (batch totals and net settlement amounts must agree). Timing differences of T+2 for BACS are standard.
**Session type**: Rolling (BACS: T+2 settlement cycle; Faster Payments: same-day)
**Data sources**: Internal: BACS submission files, internal payments ledger | External: bank clearing confirmation files, BACS settlement statements (include batch totals and net settlement amounts)
**Client examples**: Nationwide (BACS In, BACS Out as distinct modules), GoCardless (BACS as one of 8 schemes)
**Cash proof**: Required — batch submission total must equal bank clearing total; net settlement amount must reconcile to zero. Per-scheme where multiple schemes in scope.

| Stage | Agent auto-fills | User confirms |
|-------|-----------------|---------------|
| **Upload** | Detect BACS scheme file format; detect bank clearing confirmation format; infer 2 sides; recommend Rolling session with T+2 window; detect sort code + account number + BACS reference as routing key; detect batch total / settlement amount fields | Confirm whether BACS In and BACS Out are separate configs or combined; confirm other schemes to include (Faster Payments, CHAPS) |
| **Shape** | Extract sort code, account number, amount, BACS reference, input date, output date (processing/settlement date), batch total, settlement amount; normalise date formats | Confirm BACS reference field alignment between submission and confirmation (transaction reference vs originator reference); confirm batch total field identification |
| **Map** | Map amount ↔ amount, date ↔ date, BACS ref ↔ BACS ref; map batch total ↔ clearing total | Confirm reference field mapping; confirm batch total field alignment |
| **Match** | Stage 1: exact on BACS ref + amount + account; Stage 2: account + amount (date tolerance ± T+2); Stage 3: suggestions. Balance proof: batch submission total = bank clearing total per settlement cycle | Confirm date tolerance (BACS = T+2; FPS = same-day; CHAPS = same-day); confirm zero tolerance on amounts and batch totals |
| **Properties** | Enable cash proof / balance validation; standard case fields | Set ageing rules (unmatched BACS after T+2 is a break); confirm sign-off requirement; set batch total tolerance (typically zero) |

---

### C7 — Intraday Cash

**Module**: Air Cash (Intraday module)
**Description**: Real-time / intraday position monitoring using MT942 or camt.052 intraday statements. Monitors cash flows within the business day for liquidity management, covering both booked and pending entries. Air has a dedicated Intraday module (Corona Intraday) for this use case.
**Session type**: Rolling (multiple loads per day)
**Data sources**: Internal: intraday liquidity position or treasury system projection | External: MT942 intraday transaction report, camt.052 intraday bank statement
**Client examples**: ENBD (intraday workstream listed separately from EOD nostro)

| Stage | Agent auto-fills | User confirms |
|-------|-----------------|---------------|
| **Upload** | Detect MT942/camt.052 format and intraday message subtype; recommend Rolling session with intraday frequency; detect IBAN routing key | Confirm update frequency (on-receipt, hourly, every 30 min); confirm whether prior-session unmatched items carry forward |
| **Shape** | Extract MT942/camt.052 fields including entry status (pending/booked); normalise timestamps (full datetime) | Confirm pending vs booked treatment (match separately as different record types, or combine with status field) |
| **Map** | Map intraday balance and entry fields; map entry status | Confirm which balance types to track (opening ledger, current, available, projected closing) |
| **Match** | Apply intraday matching with same-day tolerance; configure balance proofing | Confirm intraday proofing requirement; confirm alert threshold |
| **Properties** | Enable balance/cash fields; configure intraday proofing | Set alert thresholds and recipients; confirm whether intraday breaks require case creation or monitoring only |

---

### C8 — Retirement Plan / BAI2

**Module**: Air Cash
**Description**: Reconciliation of bank account activity (BAI2 file) vs recordkeeping system transactions — for defined contribution / retirement plan omnibus accounts. Covers contributions, withdrawals, interest, fees, and wire transfers. Both omnibus (bank-level) and per-client-plan level reconciliation may be required.
**Session type**: Rolling (daily)
**Data sources**: Internal: FPRS recordkeeping system or equivalent | External: BAI2 bank file
**Client examples**: Fidelity (retirement plan bank account rec — omnibus + per-plan level)
**Cash proof**: Zero tolerance. Both omnibus and client plan level.

| Stage | Agent auto-fills | User confirms |
|-------|-----------------|---------------|
| **Upload** | Detect BAI2 file format (Bank Administration Institute standard); detect recordkeeping system format; infer 2 sides; recommend Rolling session; detect account number as routing key | Confirm whether omnibus-only or per-plan level required; confirm activity types in scope (contributions, withdrawals, interest, fees, wires) |
| **Shape** | Parse BAI2 record types (02 group header, 03 account identifier, 16 transaction detail, 49/98/99 trailer); extract amount, date, transaction type code, reference; normalise BAI2 type codes to descriptive activity categories | Confirm BAI2 type code to activity type mapping (BAI2 codes 475/185/195 etc. — mapping to plan-level activity categories is client-specific) |
| **Map** | Map amount ↔ amount, date ↔ date, transaction type ↔ activity type, reference ↔ reference | Confirm transaction type code alignment between BAI2 and recordkeeping system |
| **Match** | Stage 1: exact on account + reference + amount + date + type; Stage 2: account + amount + date (reference tolerance) | Confirm zero tolerance; confirm date tolerance for wire settlement timing |
| **Properties** | Enable cash proof; standard case fields | Confirm per-plan proof requirement; confirm sign-off requirement |

---

## Data Types — Configuration Properties

*Full A/U property tables for the highest-frequency types. Lighter entries for specialist types.*

---

### D1 — FX Trade Confirmations

**Module**: Air Data
**Description**: Reconciliation of FX deal bookings in the treasury/deal capture system against confirmations received from counterparties via SWIFT or electronic confirmation platform. Covers spot, forward, and FX swap deals. Confirms economic terms are agreed bilaterally before settlement.
**Session type**: Rolling (confirmations may arrive over 1–2 days for forwards)
**Data sources**: Internal: treasury/deal capture system export | External: SWIFT MT300 confirmations or platform (Traiana, DTCC)
**Client examples**: ENBD (Treasury Confirmation department — SWIFT FX confirmations)

| Stage | Agent auto-fills | User confirms |
|-------|-----------------|---------------|
| **Upload** | Detect MT300 format or trade system CSV; infer 2 sides; detect trade reference / deal ID as routing key; recommend Rolling session | Confirm counterparty scope (bilateral, CLS, platform-confirmed); confirm instrument types in scope (spot, forward, NDF, FX swap legs) |
| **Shape** | Extract: trade reference, trade date, settlement date, currency pair, bought/sold notional, exchange rate, counterparty BIC/LEI; normalise dates and amounts; derive interest/fee components | Confirm rate precision rules (decimal places and rounding basis); confirm NDF fixing/settlement differences treatment |
| **Map** | Map: trade ref ↔ confirmation ref; bought amount ↔ bought amount; sold amount ↔ sold amount; settlement date ↔ value date | Confirm counterparty identifier mapping (internal BIC vs external LEI vs counterparty short code) |
| **Match** | Stage 1: exact on trade ref + currencies + both notionals + settlement date; Stage 2: trade ref + currencies (rate tolerance); Stage 3: suggestions for unconfirmed deals | Confirm notional tolerance (usually zero); confirm rate tolerance; confirm dispute/exposure threshold |
| **Properties** | Standard case fields (trade ref, currency pair, counterparty) | Set dispute/exposure threshold; confirm netting policy; confirm sign-off requirement; set escalation path for aged unconfirmed deals |

---

### D2 — FX Forward Open Position

**Module**: Air Data
**Description**: Reconciliation of open FX forward trades in the internal ledger vs counterparty confirmation files — managing the live forward book across multiple client funds. Distinct from FX Settlement (D3) which covers settled transactions. Involves ~200,000 open positions across ~16,000 funds and ~140 clients.
**Session type**: Rolling (EOD and intraday feeds depending on counterparty)
**Data sources**: Internal: FDR (Fund Data Repository), MCH or equivalent treasury system — EOD and intraday accounting feeds | External: counterparty flat files via SFTP, or DEH (Data Exchange Hub) for non-SFTP counterparties
**Client examples**: State Street GDS — replacing manual Excel macro process; live in UAT with client GMO

| Stage | Agent auto-fills | User confirms |
|-------|-----------------|---------------|
| **Upload** | Detect internal ledger and counterparty flat file formats; detect fund/account ID + counterparty + currency pair as routing key; recommend Rolling session; note both EOD and intraday feed options | Confirm whether EOD or intraday feed required per counterparty; confirm counterparty aliasing rules (same counterparty may use different identifiers across funds) |
| **Shape** | Extract fund/account ID, counterparty, currency pair, forward value date, notional, trade reference | Confirm multi-broker counterparty aliasing approach (key complexity — same counterparty uses different IDs across relationships) |
| **Map** | Map fund ID ↔ fund ID; counterparty ↔ counterparty; currency pair ↔ currency pair; notional ↔ notional; value date ↔ value date | Confirm fund ID mapping across systems; confirm how to handle funds not yet mapped |
| **Match** | Stage 1: exact on fund + counterparty + currency pair + notional + value date; Stage 2: fund + counterparty + currency pair + value date (notional tolerance); Stage 3: exception-based for mismatches | Confirm exception model (mismatches generate exceptions for investigation — not write-offs) |
| **Properties** | Exception-focused case fields (fund ID, counterparty, currency pair, forward date) | Confirm intraday vs EOD mode per counterparty; confirm exception routing; confirm sign-off requirement |

---

### D3 — FX Settlement

**Module**: Air Data
**Description**: Reconciliation of FX trade activity vs settlement / confirmation records — confirming that FX transactions net to zero across trade date and settlement currency. Net amount + DCIP value = 0 (zero tolerance).
**Session type**: Rolling
**Data sources**: Internal: trade system | External: FX confirmation messages, DCIP (Depository Confirmation and Investment Platform) or settlement system
**Client examples**: Fidelity (Use Case 3 — FX Settlement rec)

| Stage | Agent auto-fills | User confirms |
|-------|-----------------|---------------|
| **Upload** | Detect trade system and settlement/DCIP format; detect trade date + FX currency pair as routing/grouping key; recommend Rolling session | Confirm DCIP or settlement system used; confirm currency pair scope |
| **Shape** | Extract trade date, currency pair, net amount, DCIP value, settlement reference | Confirm net amount calculation method (sum of buy vs sum of sell per currency pair per date) |
| **Map** | Map trade date ↔ settlement date; currency pair ↔ currency pair; net amount ↔ DCIP value | Confirm field alignment |
| **Match** | Stage 1: exact on date + currency pair + net amount + DCIP (sum = 0); Stage 2: net-to-zero tolerance | Confirm zero tolerance requirement; confirm how partial settlements are handled |
| **Properties** | Standard case fields | Confirm sign-off requirement |

---

### D4 — Money Market Confirmations

**Module**: Air Data
**Description**: Reconciliation of money market deal bookings (deposits, repos, CDs, call accounts) against counterparty confirmations. Confirms deal terms are agreed before funds move.
**Session type**: Rolling
**Data sources**: Internal: MM deal system / treasury front office | External: SWIFT MT320 (fixed deposits/loans), MT330 (call/notice deposits), MT340 (forward rate agreements; also used for some repo confirmations) or platform confirmation

| Stage | Agent auto-fills | User confirms |
|-------|-----------------|---------------|
| **Upload** | Detect MT320/MT330 or equivalent; detect deal reference as routing key; recommend Rolling session | Confirm instrument types in scope (overnight, term, repo, call, CD); confirm whether maturity confirmations included |
| **Shape** | Extract: deal reference, principal, interest rate, start date, maturity date, counterparty, currency; calculate interest amount | Confirm day count basis (Act/360, Act/365, 30/360 — varies by instrument and market); confirm whether repo collateral details should be matched |
| **Map** | Map deal ref ↔ confirmation ref; principal ↔ principal; maturity ↔ maturity | Confirm interest amount field alignment (rounding differences common on large principals) |
| **Match** | Stage 1: exact on deal ref + principal + maturity; Stage 2: deal ref only (interest tolerance) | Confirm principal tolerance (usually zero); confirm interest tolerance; confirm netting policy |
| **Properties** | Standard case fields | Set exposure/dispute threshold; confirm netting policy; set maturity alert rules |

---

### D5 — Payment Message Matching

**Module**: Air Data
**Description**: Reconciliation of payment instruction messages (SWIFT MT103, MT202, etc.) sent vs received acknowledgements and confirmations — ensuring messages were delivered and actioned. Distinct from BACS/Faster Payments which use scheme clearing files; this covers SWIFT message-based confirmation using transaction reference numbers (TRN).
**Session type**: Rolling
**Data sources**: Internal: SWIFT Alliance gateway or equivalent | External: SWIFT acknowledgements, internal payments system records
**Client examples**: ENBD (Payment Confirmations — TLM UD module), MUFG

| Stage | Agent auto-fills | User confirms |
|-------|-----------------|---------------|
| **Upload** | Detect SWIFT message format (MT103, MT202, MT202COV); detect TRN as routing key; recommend Rolling session | Confirm message types in scope; confirm correspondent banks in scope |
| **Shape** | Extract TRN, amount, currency, value date, ordering/beneficiary bank | Confirm TRN format and how to handle related references (52/56/57 field chain) |
| **Map** | Map TRN ↔ TRN; amount ↔ amount; value date ↔ value date | Confirm reference chain alignment |
| **Match** | Stage 1: exact on TRN + amount + value date; Stage 2: TRN only (amount tolerance) | Confirm SLA / ageing rules for unacknowledged messages |
| **Properties** | Standard case fields | Set ageing rules (e.g. same-day escalation for unconfirmed payments) |

---

### D6 — Securities Custody (Positions)

**Module**: Air Data (Securities extension)
**Description**: Reconciliation of internal portfolio / custody system positions vs custodian-reported holdings at ISIN/instrument level. The primary securities use case. Instrument ID normalisation (ISIN → SEDOL → CUSIP → Bloomberg → internal codes) is a key dependency.
**Session type**: Snapshot (close of business)
**Data sources**: Internal: Calypso, internal custody system, OMS/PMS | External: Clearstream, Euroclear, DTCC — SWIFT MT535, ISO 20022 semt.002
**Client examples**: ENBD (Custody — Calypso vs Clearstream/Euroclear)
**⚠ Dependency**: Asset Register (instrument ID normalisation) required where internal IDs ≠ ISIN

| Stage | Agent auto-fills | User confirms |
|-------|-----------------|---------------|
| **Upload** | Detect MT535/semt.002 format; detect internal position file format; recommend Snapshot session; detect ISIN as routing key; detect portfolio/account ID | Confirm portfolio/account scope; confirm position date convention (T vs T+1 settlement date accounting); confirm whether to include unsettled positions |
| **Shape** | Extract ISIN, internal instrument ID, quantity (face/nominal/units), portfolio ID, custodian location, settlement status; normalise quantity decimal precision | Confirm quantity normalisation (face vs nominal vs units can carry decimal differences for bonds); flag if internal instrument IDs differ from ISIN — Asset Register lookup required |
| **Map** | Map ISIN ↔ ISIN (or internal ID ↔ ISIN if Asset Register available); quantity ↔ quantity; portfolio ↔ portfolio | Confirm instrument identifier matching approach; confirm custodian sub-account mapping to internal portfolio |
| **Match** | Stage 1: exact on ISIN + quantity + portfolio; Stage 2: ISIN + portfolio (quantity tolerance) | Confirm quantity tolerance (usually zero); confirm T+1 settlement suppression rules |
| **Properties** | Standard case fields; recommend Snapshot sign-off | Confirm quantity tolerance; confirm settlement assumption rules; set mandatory sign-off |

---

### D7 — Securities Transactions

**Module**: Air Data (Securities extension)
**Description**: Reconciliation of trade / settlement instructions from internal OMS vs settlement confirmations from custodian or CSD. Covers equities, bonds, ETFs. SCB uses MT537 PENA messages for CSDR settlement fail penalty tracking (separate type — see D13).
**Session type**: Rolling (T+0 to T+2 depending on market)
**Data sources**: Internal: OMS/trade system | External: SWIFT MT537 (Statement of Pending Transactions), ISO 20022 semt.017 (Securities Transaction Posting Report). Note: semt.018 (Securities Transaction Status Query) may also be relevant for settlement status tracking.
**Client examples**: SCB (CSDR penalty workflow), general securities operations

| Stage | Agent auto-fills | User confirms |
|-------|-----------------|---------------|
| **Upload** | Detect MT537/semt.017 format; detect instruction reference as routing key; recommend Rolling session; detect trade and settlement dates | Confirm asset classes in scope; confirm markets and settlement cycles (T+2 equities, T+1 US, T+0 money markets) |
| **Shape** | Extract instruction reference, ISIN, quantity, consideration, trade/settlement date, counterparty, buy/sell indicator, status; normalise amounts | Confirm status code mapping (custodian codes vary between providers); confirm consideration vs price preference |
| **Map** | Map instruction ref ↔ confirmation ref; ISIN ↔ ISIN; quantity ↔ quantity; settlement date ↔ settlement date | Confirm instruction reference mapping (OMS ref vs SWIFT sender ref vs custodian ref — three IDs common) |
| **Match** | Stage 1: exact on instruction ref + ISIN + quantity + settlement date; Stage 2: ISIN + quantity + settlement date (reference tolerance) | Confirm price/consideration tolerance; confirm date tolerance for settlement cycle; confirm cancelled instruction treatment |
| **Properties** | Standard case fields with settlement date priority | Set ageing/SLA rules for fails; confirm sign-off requirement; set escalation rules for buy-in risk |

---

### D8 — Exchange-Traded Derivatives (ETD)

**Module**: Air Data
**Description**: Reconciliation of internal fund accounting records vs broker/clearing house daily statements — covering transactions, positions, and total equity (also known as net liquidation value) per fund per broker. Multi-broker (up to 11 at Citi). Requires ticker → ISIN lookup enrichment. Total equity = cash + open positions value.
**Session type**: Snapshot (daily) with intraday fresh/incremental loading modes
**Data sources**: Internal: Fund Accounting system (Eagle, SimCorp) | External: broker daily statements (proprietary CSV/Excel per broker)
**Client examples**: Citi (11 brokers, daily); clearing houses: LCH, DTCC, Eurex

| Stage | Agent auto-fills | User confirms |
|-------|-----------------|---------------|
| **Upload** | Detect fund accounting format; detect broker statement format per broker (multi-broker fan-out); detect fund ID + broker ID as routing key | Confirm broker list; confirm whether fresh or incremental loading mode; confirm clearing houses in scope |
| **Shape** | Extract fund ID, broker ID, instrument (ticker), transaction type, quantity, amount, trade date; flag ticker fields for enrichment | Confirm ticker → ISIN lookup source (Agent cannot resolve without external enrichment); confirm total equity calculation (cash + open positions) |
| **Map** | Map fund ID ↔ fund ID; broker ID ↔ broker ID; ISIN ↔ ISIN (post-enrichment) | Confirm instrument identifier mapping post-ticker enrichment |
| **Match** | Stage 1: exact on fund + broker + ISIN + quantity + amount; Stage 2: total equity proof per fund per broker | Confirm total equity tolerance |
| **Properties** | Standard case fields | Set sign-off requirement |

---

### D9 — Fixed Income / Bonds

**Module**: Air Data
**Description**: Bond holdings and coupon schedules vs custodian/clearing statements — covering both position reconciliation and coupon/income receipt verification.
**Session type**: Snapshot (positions daily; coupon events on ex/pay date)
**Data sources**: Internal: portfolio system | External: custodian MT535/semt.002, Euroclear/Clearstream
**Client examples**: Perpetual (bonds — purchase vs settled position, coupon rec as distinct requirement)

**Key A/U distinctions**: Agent detects face value vs quantity fields; user confirms face value normalisation (bonds often quoted per 100 face, quantities in actual face value). Agent applies default position matching; user confirms coupon amount tolerance (accrued interest rounding common).

---

### D10 — Fund Position / Transfer Agent (TA Rec)

**Module**: Air Data
**Description**: Fund manager's internal position records vs transfer agent (TA) records — confirming unit/share holdings agree including re-balancing. Monthly cadence. 2,000+ fund categories.
**Session type**: Snapshot (monthly)
**Data sources**: Internal: fund manager system | External: transfer agent platform
**Client examples**: Allfunds (2,000+ fund categories, re-balancing activity)

**Key A/U distinctions**: Agent detects fund ISIN/code as routing key; user confirms re-balancing logic (re-balancing transactions replace original positions — not additive, unlike standard transaction matching). User confirms monthly vs daily cadence.

---

### D11 — NAV Reconciliation

**Module**: Air Data
**Description**: Net Asset Value as calculated by the fund administrator vs the fund manager's own calculation — for fund valuation sign-off.
**Session type**: Snapshot (daily NAV or month-end)
**Data sources**: Internal: internal portfolio system | External: fund administrator NAV report, Bloomberg/Reuters pricing feeds
**Client examples**: MUFG RFI confirms NAV as a supported type

**Key A/U distinctions**: Agent detects fund code and valuation date as keys; user confirms NAV per unit tolerance (e.g. ±0.01% or small absolute amount depending on fund type) and price source (mid, bid, offer — fund admin and manager often use different sources).

---

### D12 — OTC Derivatives

**Module**: Air Data
**Description**: OTC derivative trade records vs counterparty confirmations or trade repository records — covering confirmation, lifecycle, and valuation reconciliation. Regulatory context: EMIR trade reporting.
**Session type**: Rolling
**Data sources**: Internal: Calypso, Murex | External: FpML confirmations (bilateral and European trade repositories), DTCC Harmonized XML/CSV (North America — DTCC withdrew FpML support for NA reporting), TriOptima
**Client examples**: MUFG RFI; Hargreaves Lansdown; general Air capability materials

**Key A/U distinctions**: Agent detects trade ID and LEI as keys; user confirms MTM valuation tolerance (mark-to-market differences between dealer models are expected and have agreed thresholds). User confirms EMIR reporting scope (are confirmed trades required to be reported, and does this config drive that workflow?).

---

### D13 — CSDR Settlement Penalties

**Module**: Air Data
**Description**: Reconciliation of daily settlement fail penalty notifications (MT537 PENA from CSD aggregator) vs monthly consolidated penalty statements from sub-custodians — to identify discrepancies and recover missed compensations. EU regulatory requirement.
**Session type**: Rolling (daily PENA) + Snapshot (monthly statement)
**Data sources**: Internal: daily MT537 PENA from Seccure (CSD aggregator) | External: monthly consolidated statements from Clearstream, Euroclear, BBH
**Client examples**: SCB (Standard Chartered Bank)

**Key A/U distinctions**: Agent detects ISIN + settlement date + counterparty as composite key; user confirms penalty amount tolerance (regulatory amounts should match exactly, but rounding in aggregated monthly statements occurs). User confirms sub-custodian scope.

---

### D14 — ADR Position

**Module**: Air Data
**Description**: American Depositary Receipt positions — ADR issuer/depositary bank position file vs transfer agent position file. Net of both sides must equal zero (issuer qty + transfer agent qty = 0).
**Session type**: Snapshot (daily)
**Data sources**: Internal: ADR issuer/depositary bank position file (e.g. Citi) | External: transfer agent position file (e.g. ComputerShare, EQ by Equiniti)
**Client examples**: Citi (ADR Position Rec — Citi as depositary bank vs ComputerShare as transfer agent)

**Key A/U distinctions**: Agent detects CUSIP as key; user confirms zero-net proof requirement and how rounding in unit quantities is handled.

---

### D15 — Prime Brokerage — PB Depot

**Module**: Air Data (position matching; PB Nostro uses Air Cash)
**Description**: Internal book of record vs prime broker position statements for securities. The cash equivalent (PB Nostro) uses Air Cash. Together they cover the full prime brokerage control stack.
**Session type**: Snapshot (daily)
**Data sources**: Internal: ADP, GLOSS or equivalent | External: BONY Fed, DTC, Clearstream, Euroclear, BNP, HSBC, Citi, LATAM DTC
**Client examples**: Scotia (PB Depot + PB Nostro); Nomura (Depot NIP + Nostro NIP)

**Key A/U distinctions**: Agent detects ISIN/CUSIP + fund/client ID as keys; user confirms zero quantity tolerance and which prime brokers are in scope. Note: PB Nostro (cash leg) should be configured as a **separate** C1 Nostro Cash reconciliation in parallel — this is a distinct Air Cash config, not a sub-feature of D15.

---

### D16 — Stock Record / Depository Balancing

**Module**: Air Data
**Description**: Book of record (ADP, IMPACT) vs depository/clearing system (DTC, CDS, Clearstream, Euroclear) — identifies one-sided entries, duplicate postings, and unequal quantity offsets. Also covers COD (Cash on Delivery) and COR (Cash on Receive) components. High volume (500k+ positions). Used by broker-dealers and custodians.
**Session type**: Snapshot (daily) with auto-close reports
**Data sources**: Internal: ADP (ADP061/ADP191), IMPACT, SAM/SUMMIT | External: DTC, CDS, Clearstream, Euroclear, BONYFED, BNP, HSBC, Citi
**Client examples**: Scotia (Stock Record Breaks, Firm Balancing, COD/COR across Toronto/NYA/UK/APAC)

**Key A/U distinctions**: Agent detects ISIN/CUSIP + account as keys; user confirms one-sided entry detection logic and COD/COR matching approach (shares + money for delivery/receipt events are matched together). Auto-close (broker trades outstanding on settlement date) is a distinct match pass — user must confirm whether to include.

---

### D17 — Portfolio Cash Flows

**Module**: Air Data
**Description**: Expected corporate action / income events (dividends, coupons, redemptions, maturities) vs actual cash received and posted in the portfolio system.
**Session type**: Rolling (event-driven)
**Data sources**: Internal: portfolio management system | External: custodian income records, corporate action files
**Client examples**: Perpetual (portfolio cash flows as standalone requirement)

**Key A/U distinctions**: Agent detects ISIN + event type + pay date as keys; user confirms ex-date vs pay date matching approach and income amount tolerance (withholding tax differences common across jurisdictions).

---

### D18 — Balance Sheet Substantiation / GL

**Module**: Air Data (or Air Cash where full balance proof is needed)
**Description**: GL account balances vs sub-system or source system balances — confirming that what the GL shows is supported by the underlying system of record. Accounts payable, treasury, fixed assets, HR payroll sub-systems all produce this pattern.
**Session type**: Snapshot (period-end: daily, monthly, or quarter-end)
**Data sources**: Internal Side 1: GL balance extract (Oracle Financials, SAP) | Internal Side 2: sub-system totals (Calypso, Proxima, Way4, FinnOne, Finacle, HR payroll)
**Client examples**: ENBD (Balance Sheet Substantiation dept — GL vs Calypso, Proxima, Way4, FinnOne, Finacle, HR)

| Stage | Agent auto-fills | User confirms |
|-------|-----------------|---------------|
| **Upload** | Detect both sides as internal structured data; detect GL account code as routing key; recommend Snapshot session; infer period from date distribution | Confirm GL accounts in scope; confirm period frequency; confirm whether balance proof (Air Cash) or attribute matching (Air Data) is required |
| **Shape** | Extract GL code, account name, balance type (EOD/MTD/YTD), currency, period; normalise formats | Confirm balance type alignment (GL cumulative vs sub-system transaction aggregation) |
| **Map** | Map GL code ↔ sub-system account code; balance ↔ aggregated balance; period ↔ period | Confirm account code mapping (GL chart of accounts codes often differ from sub-system codes) |
| **Match** | Stage 1: exact on GL code + balance + period; Stage 2: GL code + period (balance tolerance) | Confirm materiality threshold (% and absolute) |
| **Properties** | Standard case fields; recommend mandatory sign-off | Set materiality threshold; set mandatory sign-off; set reviewer/approver roles; set evidence requirement |

---

### D19 — Accounts Payable / Vendor Payments

**Module**: Air Data
**Description**: AP records (invoices, payments) in an ERP vs bank/GL postings — confirming vendor payments cleared correctly.
**Session type**: Rolling (daily) or Snapshot (period-end)
**Data sources**: Internal: Oracle Financials / Oracle GL, Finacle | External: bank files (where verifying bank clearing)
**Client examples**: ENBD (AP dept — Oracle GL vs Finacle)

**Key A/U distinctions**: Agent detects invoice reference + amount + vendor ID as keys; user confirms invoice reference alignment between ERP and bank (AP reference vs bank transaction reference often different). User confirms balance proof requirement per AP clearing account.

---

### D22 — Intercompany / Intersystem

**Module**: Air Data
**Description**: Two internal systems — ensuring data consistency across business units, subsidiaries, or system boundaries. No domain-specific logic. Fully driven by source data.
**Session type**: Rolling or Snapshot (depends on use case)
**Data sources**: Any two internal structured datasets
**Client examples**: MUFG; implicit in most large bank implementations

| Stage | Agent auto-fills | User confirms |
|-------|-----------------|---------------|
| **Upload** | Detect file formats; identify likely business key fields from column names and value uniqueness; suggest session type from data pattern | Confirm business key field(s); confirm session type; confirm scope (full extract vs delta) |
| **Shape** | Suggest normalisation rules (case, date formats, leading zeros); detect missing/extra record patterns | Confirm which fields to compare; confirm normalisation rules |
| **Map** | Suggest field mappings from column name similarity; flag ambiguous columns | Confirm all field mappings; confirm golden source side |
| **Match** | Stage 1: exact on business key + all comparison attributes; Stage 2: business key only (flag attribute diffs) | Confirm variance thresholds; confirm exact vs fuzzy per field |
| **Properties** | Standard case fields | Confirm golden source designation; confirm ownership for breaks |

---

### D23 — Interest Rate Reference Data

**Module**: Air Data
**Description**: Interest rates in an internal tool vs a finance team golden source spreadsheet — to validate or correct rates. Produces a correction CSV for import back into the internal tool.
**Session type**: Snapshot (ad-hoc or periodic)
**Data sources**: Internal: Finance team XLS (golden source) | External/target: Internal tool CSV extract
**Client examples**: Internal SmartStream process

**Key A/U distinctions**: Composite key is date + interest_code. Zero tolerance — any difference is a discrepancy. Output is a correction file (same format as inbound) + report. Agent detects the composite key; user confirms output file format requirement and correction file schema.

---

### D26 — Commodity / Energy Trading

**Module**: Air Data
**Description**: ETRM instrument data vs external market data — covering expiry date validation and price curve reconciliation. Control-focused: mismatches in expiry dates caused real trading incidents. Previously Excel/VBA macros.
**Session type**: Snapshot (daily)
**Data sources**: Internal: OpenLink Endur, Allegro, ION (ETRM) | External: Swaps Monitor (RDS API), Odyssey
**Client examples**: Mercuria (Endur expiry date vs Swaps Monitor via RDS; OpenLink price curves vs Odyssey)
**Sub-types**: (1) Expiry Date Rec — option contract expiry dates; (2) Price Curve Rec — constructed complex price curves

**Key A/U distinctions**: Agent detects contract code + contract month + exchange code as composite key; user confirms ETRM API/connectivity setup (OpenLink GPI/API, RDS API — non-standard integrations requiring connector configuration). Zero tolerance on expiry dates; agreed threshold for price curve tolerance.

---

### D27 — FinTech / Super-App Transactions (High Volume)

**Module**: Air Data
**Description**: High-volume consumer transaction records across multiple business lines (transport, food, payments) vs GL/finance system. Event-based, not file-based. 60M+ transactions/day.
**Session type**: Rolling (intraday or EOD)
**Data sources**: Internal: event streaming platform / data warehouse (Snowflake) | External: Oracle PSGL (PeopleSoft GL)
**Client examples**: Grab (Transport + Food + GrabPay — 60M txns/day)

**Key A/U distinctions**: Agent detects transaction ID + business line as keys; user confirms Snowflake connectivity setup (non-SFTP, requires REST API or Snowflake native connector), business-line-specific matching rules (each product vertical has different transaction type logic), and intraday vs EOD mode preference.

---

### D28 — Invoice / AP 3-Way Matching

**Module**: Air Data
**Description**: Supplier invoices vs purchase orders (PO) vs goods receipt (GR) — a 3-way match confirming that what was ordered, received, and invoiced agree before payment release. Non-financial / procurement context.
**Session type**: Rolling (daily/batch)
**Data sources**: Internal: Oracle AP invoices, PO records, GR / DDT (delivery notes) | Note: 3 sides required
**Client examples**: Central Department Store Thailand (Oracle AP — invoice vs GR, manual match rules, markdown/adjustment rows, multi-line PO)

**Key A/U distinctions**: Requires 3 sides (Air Data supports N-way matching). Agent detects supplier number + PO number as routing key; user confirms DDT/GR reference alignment and markdown/adjustment row handling rules. Agent flags this as a 3-way configuration (unusual); user confirms match types required (1:1, 1:many, many:many).

---

### D29 — Sanctions Reconciliation

**Module**: Air Data (with enhanced PII controls)
**Description**: Payment records vs sanctions screening system results — tracking exceptions with cross-institution exception IDs. Compliance control type rather than financial balance rec. PII data in narrative fields requires encryption.
**Session type**: Rolling (real-time or daily)
**Data sources**: Internal: CAMT payment files (NPP-linked), sanctions screening platform output
**Client examples**: Westpac (Sanctions Recs — specific PII encryption requirements, hosted on separate HC instance)

**Key A/U distinctions**: Agent detects payment reference + screening relationship ID as keys; user must confirm PII encryption requirements (narrative fields must be encrypted at rest and in transit — role-based decryption for authorised investigators only) and exception ID preservation policy (IDs shared with Other Financial Institutions must not be changed). This type requires a compliance review before activation.

---

## Agent Capability Principles

### Always attempt automatically

- File format and structure detection (MT940, MT950, MT535, MT537, camt.052/053, semt.002, semt.017, BAI2, MT300, MT320, MT330, MT340, FpML, CSV, XML, JSON)
- Standard field extraction from known SWIFT/ISO formats
- Session type recommendation (Rolling for continuous flows; Snapshot for period-end)
- Routing key detection (IBAN for cash, ISIN for securities, TRN/deal ref for FX/payments, client ID for retail cash)
- Date normalisation → ISO 8601
- Standard field mappings between known counterpart formats
- Domain-appropriate default matching strategy
- Debit/credit and sign convention detection

### Always ask the user

- **Tolerance thresholds** — amount, quantity, value, rate tolerances. Every number that determines whether a difference is acceptable is a financial risk decision.
- **Write-off limits** — maximum amount that can be written off without escalation.
- **Regulatory flags** — client money (CASS 7/9), safeguarding, MiFID 2, CSDR, EMIR.
- **Sign-off and approval workflow** — who approves, how many levels, what evidence is required.
- **Reference field business logic** — how internal reference codes are constructed. Not derivable from file content alone.
- **Netting policies** — counterparty agreement-driven.
- **Escalation rules** — SLA thresholds, who receives alerts.
- **Golden source designation** — ownership decision for inter-system types.

### Attempt but flag for confirmation

- **Accounting convention** (double-entry vs mirror): usually detectable from signs, but confirm before activation.
- **Reference field mapping between sides**: suggest from column name analysis, but validate — mismatches are the most common cause of false breaks.
- **Balance type alignment** (EOD/MTD/YTD): detectable, but confirm when GL and sub-system use different aggregation.
- **Asset Register / instrument ID mapping** (D6, D7, D8, D9, D14–D16): flag if internal IDs ≠ ISIN. Asset Register dependency must be surfaced to user before proceeding.
- **ISO 20022 vs legacy MT format selection** (all cash and securities types): detect which format the client is using; flag if a mix of MT and ISO 20022 formats is present across data sources (common during the migration period through November 2027).
- **3-way or N-way configurations** (D28, and Prime Brokerage combined): flag the unusual structure and confirm before building.

---

## Wizard Stage Configuration Reference

> **How to read this section.** For each of the five Onboarding Wizard stages this table lists every significant configuration decision the agent must make. Each decision is classified as one of three dispositions:
>
> - **Auto** — agent fills without interrupting the user. Deterministic from file content or rec-type domain knowledge.
> - **Agent-suggests → confirm** — agent proposes a value based on analysis; user reviews and can accept or override before proceeding.
> - **Must-confirm** — agent cannot fill this reliably. The decision is policy-specific, risk-critical, or ambiguous. The agent blocks progress until the user provides a value.
>
> *Rec-type variations* column notes where behaviour differs from the default for specific rec types. See the per-type A/U tables in the Cash Types and Data Types sections for the full per-type detail.

---

### Stage 1 — Upload Your Data

| Decision / Field | Disposition | Agent behaviour | Rec-type variations |
|---|---|---|---|
| **Number of sides** | Auto | Always 2 for standard configurations. Infer from rec type. | D28 (Invoice/GR 3-Way): detect 3 sides from uploaded files and flag unusual structure before proceeding. PB combined (D15 + C1): two separate configs recommended — flag and ask. |
| **Session type** (Rolling vs Snapshot) | Auto | Rolling for continuous transaction flows. Snapshot for period-end position and balance checks. Derive from rec-type domain. | Rolling: C1–C7, D1–D5, D10–D13, D17–D24, D27, D29. Snapshot: C8, D6–D9, D14–D16, D25–D26. D28 varies by client — flag and ask. |
| **File type detection** (CSV, Excel, XML, JSON, MT, ISO 20022, BAI2, FpML) | Auto | Detect from uploaded sample bytes and MIME type. Match against all supported formats. | SWIFT MT formats (C1, C2, D11): detect MT number from header. ISO 20022 (C1, C2, D6–D8): detect namespace from root element. BAI2 (C8): detect from record-type codes. FpML (D17): detect from XML schema reference. |
| **SWIFT format variant** (MT940 vs MT950 vs camt.053, MT535 vs semt.002, etc.) | Auto | Parse format header to confirm exact MT variant or ISO 20022 message type. Note if both MT and ISO 20022 present for same side. | Flag when client mixes MT and ISO 20022 across sides or feeds — common during ISO 20022 migration period (extended to Nov 2027 for MT9xx). |
| **Encoding and field separator** | Auto | Detect from sample bytes (UTF-8, UTF-16, Latin-1). Detect CSV delimiter (comma, pipe, tab, semicolon) by frequency analysis. | No variation. |
| **Recommended file pattern** (e.g. `LEDGER_*.csv`) | Agent-suggests → confirm | Infer pattern from uploaded sample filename. Present the suggested pattern for user to confirm or edit. | No variation. |
| **Record types** (single vs multi-record configuration) | Agent-suggests → confirm | Detect if the sample file contains multiple record-type headers or mixed data structures (e.g. transactions + balances in one file). Suggest splitting into Record Types. | C1 (cash + intraday in one MT942/MT940 feed): recommend separate Record Types. D6–D9 (positions + transactions in one SEMT file): flag and suggest separation. |
| **Data source type** (manual upload, SFTP, REST API) | Must-confirm | Cannot determine from file content. Present options and ask. | D27 (High-Volume / Snowflake): prompt for REST API. D5 (Core Banking): likely SFTP. Present options for all types. |
| **SFTP / REST API connection details** (host, path, credentials, endpoint URL) | Must-confirm | Agent provides the field structure; user must supply values. Never auto-populate credentials. | No variation. |
| **Routing key field** (IBAN, account number, ISIN, fund code, deal ref, client ID) | Agent-suggests → confirm | Detect candidate routing key from sample data: IBAN pattern for bank statements; ISIN/SEDOL/CUSIP for securities; TRN/deal ref for FX; client reference for retail recs. Present suggestion. | C1/C2 (MT940/camt.053): IBAN detected from field 25. D6–D9 (securities): ISIN detected from field 35B / Instrument ID. D17 (FX): deal reference from field 20. |
| **Message Feed IDs** (for multi-reconciliation configurations) | Agent-suggests → confirm | Detect if file contains multiple logical data streams (e.g. multiple account numbers in one feed). Suggest Feed ID structure. Confirm before building. | Multi-entity setups (D25 Fund Accounting, D23 Agency/Custodian): multiple Feed IDs likely required. |
| **Default configuration** (catch-all for unrouted messages) | Agent-suggests → confirm | Enable by default for configurations using Message Feed routing. Suggest 'catch-all' and explain its role. User confirms scope. | No variation for multi-feed configs. Not applicable for single-feed / manual-upload configurations. |
| **Air Cash Transformer integration** (for SWIFT/CAMT/Aurora/Corona conversion) | Agent-suggests → confirm | Detect if input is in a format requiring pre-processing (Aurora, Corona, non-standard CAMT variants). Suggest Transformer integration and explain. | C1, C2 (migrated Aurora/Corona data): flag Transformer dependency. Standard MT940 / camt.053: no Transformer needed. |
| **Accounting convention** (double-entry opposite signs vs mirrored same signs) | Agent-suggests → confirm | Detect sign pattern from sample transaction data: opposite signs = double-entry; same signs = mirrored. Flag the detection and ask user to confirm before configuration is built. | C1 Air Cash default: two strategies pre-built (double-entry + mirrored). For all other types: detect and confirm. |

---

### Stage 2 — Shape Your Data

| Decision / Field | Disposition | Agent behaviour | Rec-type variations |
|---|---|---|---|
| **Standard field extraction** (from SWIFT MT and ISO 20022 messages) | Auto | Parse known format specifications: MT940 field tags (25, 28C, 60F, 61, 86), camt.053 XML paths, semt.002 elements, MT300 trade fields, etc. Map to target columns automatically. | All SWIFT/ISO formats: fully auto. CSV/XML/JSON with custom schemas: auto-detect column names, map to standard target names. |
| **Date field detection** | Auto | Identify date-pattern columns across all feeds. Normalise to ISO 8601 (YYYY-MM-DD). Detect date format from sample values (YYYYMMDD, DD/MM/YYYY, epoch, etc.). | MT940 field 61: value date in MMDD format — auto-expand to full ISO 8601. FpML (D17): multiple date types (trade date, settlement date, maturity) — extract all and present. |
| **Amount / quantity field detection** | Auto | Identify numeric columns that represent monetary amounts, quantities, or market values. Detect scale (units, thousands, millions). | Securities (D6–D9, D14–D16): distinguish quantity (shares) from market value (currency). Both must be extracted and typed correctly. Commodity (D28 variant): volume in non-currency units (barrels, MWh) — auto-detect units label. |
| **Currency field detection** | Auto | Detect ISO 4217 currency codes in data. Tag amount columns with their currency. | Multi-currency configurations (C1, C2, D1, D11): detect per-record currency. Single-currency configurations: detect and fix for the config. |
| **Data type assignment** (String, Number, Date, Boolean) | Auto | Infer data type from sample values. Run data type verification automatically on completion (introduced v9.13). Surface anomalies. | Flag when a column has mixed types (e.g. amount field that sometimes contains text like 'N/A'). |
| **Data type verification run** | Auto | Triggered automatically on completion of Shape. Results shown as a background task; agent surfaces any rows that fail type checks. | No variation. |
| **Debit/credit sign convention detection** | Agent-suggests → confirm | Detect from sign pattern in sample: positive credits with negative debits (standard banking), DR/CR text flags, separate debit and credit columns. Propose the convention detected and confirm. | C1/C2 (cash): most critical — sign errors cause all transactions to break. Confirm before proceeding. D4 (Inter-company): sign convention is entity-perspective-dependent; always confirm. |
| **Reference field extraction** | Agent-suggests → confirm | Detect candidate reference fields (TRN, deal ref, IBAN, client ID). For SWIFT narratives (field 86), apply pattern extraction (e.g. `/OCMT/`, `/CHGS/` sub-fields). Present extracted references and ask user to validate the extraction logic. | C1/C2 (MT940 field 86 narrative): reference extraction from free text — suggest regex pattern, user must validate. D17/D18 (FX): deal reference and confirmation reference are separate fields — both must be extracted and distinguished. |
| **Custom fields** (derived / composite columns via formula) | Must-confirm | Agent cannot invent business logic. Prompt user: "Do you need any derived fields (e.g. composite reference, net amount calculation, currency-adjusted value)?" Provide formula builder. | D6–D9 (securities with internal IDs): composite key (ISIN + account + settlement date) often required — flag this pattern and offer to build. D11 (Payment): composite reference (end-to-end ID + transaction ref) is common — offer template. |
| **Modify dataset** (bulk formula applied to existing column) | Must-confirm | Agent cannot know what transformations the client's data requires. Prompt: "Do any fields need bulk transformation (e.g. strip leading zeros, extract substring, reformat amount)?" | Common pattern: strip leading zeros from reference fields (Scotia CDS, MUFG patterns). Agent can suggest this if it detects leading-zero patterns in reference columns. |
| **Balance type alignment** (EOD vs MTD vs YTD for GL-facing types) | Agent-suggests → confirm | Detect balance type label from column headers or data values. Where GL and sub-system use different aggregation windows, flag the mismatch and ask user to confirm which to use. | C8 (GL Substantiation), D5 (Core Banking GL), D25 (Fund Accounting): always flag and confirm. |

---

### Stage 3 — Map (Process Your Data)

| Decision / Field | Disposition | Agent behaviour | Rec-type variations |
|---|---|---|---|
| **AI Mapping suggestions** (using AI Mapping button) | Agent-suggests → confirm | Agent analyses uploaded sample data and column names across both sides. Produces suggested mapping pairs (Side 1 field ↔ Side 2 field representing the same concept). User reviews, accepts, rejects, or supplements. Agent cannot lock in mappings without user review. | Cash (C1–C8): standard field pairs well-understood (Value Date ↔ Settlement Date, Amount ↔ Amount). Securities (D6–D9): quantity and market value must be mapped separately — agent flags if only one is mapped. |
| **Mapping column names** | Agent-suggests → confirm | Propose canonical column names from domain vocabulary (e.g. "Value Date", "Settlement Date", "Transaction Reference"). User can rename. | FX (D17/D18): trade-specific names (Trade Date, Maturity Date, Notional, Rate) — agent uses FX vocabulary. Payments (D11): use ISO 20022 element names as default. |
| **Reference field cross-side mapping** | Agent-suggests → confirm | Identify the most likely reference field pairs for matching (e.g. Side 1 "TRN" ↔ Side 2 "Reference"). Flag if the best candidate has low match rate on sample data (suggests the reference logic differs between sides). | This is the most common cause of false breaks. Always surface match-rate confidence score alongside the suggestion. If confidence < 80%, escalate to Must-confirm. |
| **Transforms** (display-only format changes) | Agent-suggests → confirm | Apply standard transforms automatically where the format mismatch is clear (e.g. date format normalisation, leading-zero padding for account numbers). For non-standard transforms, suggest and confirm. | D6–D9 (ISIN ↔ SEDOL ↔ CUSIP via Asset Register): this is not a display transform — flag as Asset Register dependency (see Open Question 1). |
| **Summaries** (aggregate calculations per group) | Agent-suggests → confirm | Suggest two standard summaries for all configurations: (1) sum of amounts, (2) count of records. Present as defaults user can accept or remove. Suggest additional summaries relevant to rec type (e.g. net position for securities, total notional for FX book). | C1/C2 (cash proof): suggest opening balance, closing balance, and transaction sum as the three-way proof components. D6–D9 (securities): suggest quantity sum + market value sum. D25 (Fund Accounting): suggest NAV per share + total AUM. |
| **Decimal / thousands separator display format** | Agent-suggests → confirm | Detect from sample data values. Suggest format (European: 1.234,56 vs US: 1,234.56). Confirm with user. | No variation in detection logic. All configurations require confirmation given the financial materiality of incorrect decimal handling. |

---

### Stage 4 — Match (Process Your Data)

| Decision / Field | Disposition | Agent behaviour | Rec-type variations |
|---|---|---|---|
| **Default matching strategy selection** | Agent-suggests → confirm | Select domain-appropriate default strategy based on rec type. For Air Cash types: apply Cash proof strategy. For transaction types: apply transaction matching. For position types: apply snapshot comparison. Present selection with rationale. | C1 Air Cash: two pre-built strategies (Double-entry, Mirrored) — detect which applies from sign convention confirmed in Stage 2. D17/D18 (FX): strategy must cover trade date matching + settlement date matching as separate stages. |
| **Lightning AI matching criteria** (using "Use AI matching" button) | Agent-suggests → confirm | Agent analyses unmatched data and Map-stage mappings to generate initial matching criteria (field selection, tolerance defaults). Produces a draft strategy. User reviews and confirms before it becomes active. | All types: AI-generated criteria are a starting point, not final. User must validate that the proposed key fields align with the business meaning of a 'match'. |
| **Stage 1 criteria** (1:1 exact match fields) | Agent-suggests → confirm | Propose primary key fields for exact matching based on rec type defaults (e.g. Value Date + Reference + Amount for nostro; ISIN + Settlement Date + Quantity for securities). Confirm before building. | C1 nostro: Value Date + Reference1 + Amount (sum = 0 for double-entry). D6–D9 securities positions: ISIN + Account + Period End Date + Quantity. D17 FX: Deal Reference + Value Date + Currency + Notional. |
| **Stage 2 criteria** (n:m relaxed / grouped matching) | Agent-suggests → confirm | Suggest relaxed criteria based on rec type patterns (e.g. same-day amount netting; reference range grouping). Propose but do not auto-activate without confirmation. | C1: same-day Value Date + Reference netting (sum = 0). D11 payments: net settlement batch grouping. D25 fund accounting: daily NAV tolerance window. |
| **Stage 3 criteria** (AI suggestion / near-match) | Auto | Enable AI suggestion stage by default for all configurations. This stage generates candidate matches for reconciler review — it does not auto-match. | No override needed. Users may disable if the reconciliation type has strict exact-match-only policy (e.g. D29 Sanctions). |
| **Amount tolerance** | Must-confirm | Agent proposes 0 (exact) as the safe default. Must ask: "What is the acceptable amount difference for a match? (0 = exact only)". | C1/C2 nostro: small FX rounding tolerances common (e.g. ≤ £1.00 or ≤ 0.01%). D21 (FX Cash Fees): brokerage fee tolerances vary by counterparty agreement. D28 (Invoice GR): VAT rounding tolerances needed. Always client-specific. |
| **Date tolerance** | Must-confirm | Agent proposes 0 (same-day) as the safe default. Ask: "How many days' settlement date difference is acceptable for a match?" | C1 nostro: 0 (same-day) typical for Stage 1; up to 2 days for Stage 2. D17/D18 FX: settlement date tolerance based on currency pair convention (T+2 standard FX). D6/D7 securities: settlement date tolerance based on market (T+2 equities, T+1 US). |
| **Quantity / rate tolerance** | Must-confirm | For non-cash types only. Agent cannot determine acceptable quantity or rate differences. Must ask. | D6–D9 (securities quantities): typically 0. D17/D18 (FX rate): rate tolerance sometimes allowed for confirmations vs actual settlements. D28 (commodity volumes): tolerance based on metering precision. |
| **Netting / grouping policy** | Must-confirm | Agent detects if the data pattern suggests netting (many-to-one or many-to-many reconciliation). Must ask: "Should records be grouped for net matching, or must each record match 1:1?" This is a counterparty agreement-driven decision. | D11 (Payment): BACS/CHAPS netting is bank-side behaviour, not internal policy. D4 (Inter-company): netting by legal entity is a treasury policy decision. D21 (FX Cash Fees): netting by broker is agreement-specific. |
| **Sign convention for matching** (sum = 0 vs same sign) | Agent-suggests → confirm | Derived from accounting convention confirmed in Stage 2. Apply to matching criteria. Flag: "Based on the sign convention you confirmed (double-entry / mirrored), the matching strategy will use [sum = 0 / same-direction] amount checks. Confirm this is correct." | C1 Air Cash: double-entry → sum = 0; mirrored → same-sign amount. D4 (Inter-company): always confirm — cross-entity sign conventions frequently misaligned. |
| **Activate / deactivate individual stages** | Auto | All stages created as active by default. Agent does not deactivate stages automatically. | User may deactivate Stage 3 (AI suggestions) for strict policy types post-creation. |

---

### Stage 5 — Set Properties / Workflow

| Decision / Field | Disposition | Agent behaviour | Rec-type variations |
|---|---|---|---|
| **Write-offs enable/disable** | Agent-suggests → confirm | Enable by default for cash reconciliation types (C1–C8) where amount differences are expected (FX rounding, charges). Disable by default for position types where quantity differences are not write-offable. Present suggestion and ask user to confirm. | C1–C8: suggest enabled. D6–D9 securities positions: suggest disabled. D17 FX: suggest enabled (rate-driven rounding). D29 Sanctions: suggest disabled (no write-offs on compliance recs). |
| **Write-off threshold** | Must-confirm | Agent cannot determine an acceptable write-off limit. Ask: "What is the maximum amount that can be written off without escalation?" | Always client-specific. C1 nostro: often £50–£500 per item. D21 fees: often matches the tolerance. Cannot be defaulted. |
| **Record editing enable/disable** | Agent-suggests → confirm | Disabled by default. Suggest enabling for types where reconcilers frequently need to correct reference fields on unmatched items. Ask before enabling. | D4 Inter-company: often enabled so analysts can correct entity codes. D11 Payment: sometimes enabled for narrative field correction. C1 nostro: typically disabled — corrections made via new transactions. |
| **Editable fields selection** (when record editing is enabled) | Must-confirm | Agent cannot determine which fields the client allows reconcilers to edit. Must ask. Provide field list from Shape stage for user to select from. | No auto-selection possible. User decision driven by internal controls and audit requirements. |
| **Approval / sign-off workflow enable/disable** | Must-confirm | Cannot determine if client requires a sign-off workflow. Must ask: "Does this reconciliation require a second-person approval before sessions are marked as reconciled?" | CASS 7/9 (C5): regulatory requirement — must prompt as a must-confirm with regulatory context. D29 Sanctions: compliance sign-off often required. Smaller organisations may not need two-person sign-off. |
| **Sign-off approver roles** | Must-confirm | Only ask if sign-off workflow is enabled. Must ask which roles are approvers. | No auto-derivation possible. |
| **Number of sign-off levels** | Must-confirm | Only ask if sign-off workflow is enabled. | Multi-level (e.g. team lead + manager) common for regulatory types (CASS, EMIR). |
| **Case fields** (metadata captured when exceptions are raised) | Agent-suggests → confirm | Suggest a standard set: Priority (High/Medium/Low), Reason Code (standard taxonomy), Assigned To (user/team), Due Date. User can add domain-specific fields. | D29 Sanctions: suggest adding Exception ID (cross-institution portability) and Screening System Reference as mandatory case fields. D17/D18 FX: suggest Counterparty, Currency Pair, Trade Date. D28 commodity: suggest Contract ID, Commodity, Volume Difference. |
| **Case priority defaults** | Agent-suggests → confirm | Suggest High for regulatory types, Medium for standard financial recs. Confirm. | D29 Sanctions: always High. D6–D9 securities (CSDR): High (settlement fail penalty implications). C1/C2 nostro: Medium typical. |
| **Regulatory flag** (CASS 7/9, CSDR, EMIR, MiFID II, safeguarding) | Must-confirm | Agent cannot determine regulatory scope. Always ask: "Is this reconciliation subject to any regulatory requirement (CASS, CSDR, EMIR, MiFID II, other)?" Flag that a 'Yes' answer may require additional configuration review. | C5 (PSP/CASS): prompt proactively. D7/D8 (CSDR settlement discipline): prompt proactively. D29 Sanctions: compliance flag rather than CASS/CSDR — still prompt. |
| **Cash proof / balance fields** (for Air Cash types) | Auto | Automatically enable cash proof formula (closing balance difference − transaction difference − adjustments = 0) for all C-series types. Populate the standard fields. | C1–C8: auto-configure. D-series: not applicable. Mixed Air Cash + Air Data (e.g. CASS C5 + D6): configure proof for the cash component only. |
| **Intraday proofing** | Agent-suggests → confirm | Detect if intraday data source (MT942 / camt.052) was connected in Stage 1. If yes, suggest enabling intraday proof run. Confirm with user. | C1/C2 (nostro with intraday feed): suggest enabled. All other types: not applicable. |
| **Reconciliation settings** (decimal format, sign-off threshold rules) | Agent-suggests → confirm | Apply decimal format detected in Stage 3. Apply sign-off rules consistent with the workflow configured above. Present combined summary for final confirmation before activation. | No type-specific variation in the confirmation step itself — all configurations go through this final review gate. |
| **Golden source designation** (which side is authoritative for break resolution) | Must-confirm | Cannot determine ownership. Ask: "If an unmatched item cannot be resolved, which side of this reconciliation is the authoritative record (golden source)?" | D3/D4 (Inter-company, Inter-entity): golden source is the entity-holding-the-position, varies by legal structure. D25/D26 (Fund Accounting): custodian is typically golden source, but TPA-administered funds may differ. Always ask. |
| **Escalation rules** (SLA thresholds, alert recipients) | Must-confirm | Cannot determine SLA from file content. Ask: "How many days can an item remain unmatched before it is escalated? Who should receive alerts?" | All types. Regulatory types (CASS, CSDR) may have externally mandated SLA windows — flag this and suggest the user verify regulatory deadlines. |
| **PII encryption settings** | Must-confirm | Detected via rec-type classification only (D29 Sanctions). If D29 is identified, proactively ask about PII encryption requirements before activation. Otherwise not raised. | D29 Sanctions only: ask about field-level encryption, role-based decryption, and whether a separate hosted instance is required. |

---

### Summary: Classification Count by Stage

| Stage | Auto | Agent-suggests → confirm | Must-confirm |
|---|---|---|---|
| 1 — Upload | 4 | 7 | 4 |
| 2 — Shape | 5 | 5 | 3 |
| 3 — Map | 1 | 5 | 0 |
| 4 — Match | 3 | 5 | 4 |
| 5 — Properties | 3 | 6 | 8 |
| **Total** | **16** | **28** | **19** |

> The high Must-confirm count in Stage 5 reflects the concentration of policy, regulatory, and risk-threshold decisions at the end of the wizard — consistent with the principle that operational parameters cannot be derived from data files alone. Stage 3 (Map) has the lowest Must-confirm count because the AI Mapping button handles most decisions as suggestions rather than forcing user-initiated input.

---

## Open Questions

1. **Asset Register availability**: D6–D9 and D14–D16 all depend on instrument ID resolution (ISIN ↔ SEDOL ↔ CUSIP ↔ internal codes). Is the Asset Register (PGS-35909) available in 9.15, or does the agent need to flag this as a blocker at onboarding time?
2. **3-way matching (D28, D15+C1 combined)**: Does the current Air Onboarding Wizard support 3-side configurations in a guided way, or does this require manual setup steps outside the wizard?
3. **DPC boundary for BACS/Faster Payments (C6)**: C6 covers the internal ledger vs bank clearing side. At what point does a BACS/FPS rec cross into DPC territory (scheme-level settlement netting)? The agent should know which path to direct the user down.
4. **PII encryption (D29 Sanctions)**: What controls exist in Air for field-level encryption of PII in case/narrative fields? Does this need a separate HC instance as per Westpac, or is it a configuration option?
5. **High-volume / Snowflake (D27)**: REST API data sources were introduced in 9.15 — does this cover Snowflake, or does D27 require a custom connector?
6. **BAI2 format (C8)**: Is BAI2 ingestion supported natively in Air Cash, or does it require a Transformer / pre-processing step before loading?
7. **Multi-scheme PSP (C5)**: GoCardless runs 8 payment schemes in a single config. Does the Message Feed ID routing model support scheme-as-routing-key, or does each scheme need its own config?
8. **CASS dual-module (C5 + D6 combined)**: CASS requires Air Cash (client money) + Air Data (client assets) together. Should these be two linked configs, or is there a combined onboarding path?

---

*Sources: `context-documents/reconciliation-types.md` — client-validated across ENBD, GFH, Sarwa, Grab, KNET, Citi (ETD/ADR), SCB, Hargreaves Lansdown, GoCardless, Nationwide, Allfunds, Fidelity, Skyband, MUFG, RBC, Perpetual, Worldline/DBS, Scotia, Nomura, State Street GDS, Westpac, Mercuria, Central Dept Store Thailand, and others.*

*Format accuracy reviewed 2026-05-03 against SWIFT ISO 20022 message definitions, BAI2 specification, and iotafinance.com ISO 20022 reference. Competitive coverage reviewed against Duco, AutoRek, Trintech, Gresham/Clareti, Fund Recs, NeoXam/Aro, ReconArt, and Simetrik.*

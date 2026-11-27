# AGENTS.md — Asterisk Autonomous Banking Fraud & Compliance Platform

## Architecture Overview

**Asterisk** is a multi-agent autonomous banking fraud prevention, forensic investigation, and RBI/FIU-IND compliance platform built on the **Google Gemini Platform** and **Google Agent Development Kit (`google-adk`)**.

```text
Incoming UPI / IMPS / NEFT / Dispute / KYC Payload
                       │
                       ▼
        ┌──────────────────────────────┐
        │ Model Armor Input Firewall   │  (asterisk_agent/guardrails.py)
        │ before_model_callback        │  Blocks prompt injections pre-LLM
        └──────────────┬───────────────┘
                       │
                       ▼
        ┌──────────────────────────────┐
        │ root_agent                   │  asterisk_orchestrator
        └──────┬───────┬───────┬───────┘
               │       │       │
      ┌────────▼─┐  ┌──▼───────────────┐  ┌────────────────────┐
      │ triage_  │  │ forensic_        │  │ compliance_        │
      │ sentinel │  │ investigator     │  │ officer            │
      │ (Flash)  │  │ (3.1-Pro + Think)│  │ (3.1-Pro)          │
      └──────────┘  └────┬────────┬────┘  └──────┬─────────────┘
                         │        │              │
                 ┌───────▼──┐  ┌──▼──────────────▼───┐
                 │ Skill    │  │ Core Banking MCP    │
                 │ Toolset  │  │ (FastMCP / stdio)   │
                 └──────────┘  └─────────────────────┘
```

## Directory Structure

```text
Asterisk/
├── asterisk_agent/                     # Google ADK multi-agent package
│   ├── agent.py                        # root_agent, triage_sentinel, forensic_investigator, compliance_officer
│   ├── guardrails.py                   # Model Armor input firewall & ADK before_model_callback
│   ├── mcp_banking_server.py           # FastMCP core banking server backed by CSV tables
│   ├── scenarios.py                    # Red Team vs. Blue Team demo engine & script runner
│   ├── server.py                       # FastAPI + ADK to_a2a() server (/.well-known/agent-card.json)
│   └── skills/                         # Runtime banking domain skills (SkillToolset)
│       ├── mule-ring-investigation/    # SKILL.md + references/velocity-thresholds.md + scripts/graph_centrality.py
│       ├── rbi-str-compliance/         # SKILL.md + assets/str_template.json
│       └── kyc-forgery-audit/          # SKILL.md + scripts/verify_ledger_math.py
├── frontend/                           # React + Vite split-screen Red Team vs. Blue Team console
├── tests/                              # Pytest verification suite
│   └── test_skills_and_math.py
├── transactions.csv                    # Core banking synthetic transactions
├── accounts.csv                        # Core banking synthetic accounts
├── customers.csv                       # Core banking synthetic customers
├── asterisk_pipeline.py                # Legacy batch pipeline & Evidence Brain support
└── AGENTS.md                           # This document
```

> **Note:** Workspace builder reference skills in `.agents/skills/` are strictly separated from Asterisk's runtime `asterisk_agent/skills/` folder and are ignored by Git.

## Deterministic Verification & Governance Rules

1. **Zero LLM Mental Math:**
   - All mule-ring graph topology metrics (fan-in/fan-out ratios, temporal burst density, shared-device counts) MUST be computed by `asterisk_agent/skills/mule-ring-investigation/scripts/graph_centrality.py`.
   - All bank statement reconciliations (opening/closing balances, row-by-row debits/credits, rounding anomalies) MUST be computed by `asterisk_agent/skills/kyc-forgery-audit/scripts/verify_ledger_math.py` using exact `Decimal` arithmetic.
2. **RBI / Institutional High-Value HITL Guardrail:**
   - `freeze_account()` in `asterisk_agent/mcp_banking_server.py` deterministically blocks autonomous freezes on any account with `current_balance > ₹5,00,000` unless a verified `HITL-APPROVE-*` policy token is supplied by a human analyst via the A2UI Decision Card.
3. **Model Armor Pre-Inference Firewall:**
   - Every text payload passes `asterisk_agent/guardrails.py` (`before_model_callback`) before Gemini inference. Detected prompt injections are logged, sanitized, and short-circuited into a critical security alert.

## Local Startup & Verification Commands

```bash
# 1. Activate Python 3.11 virtual environment
source .venv/bin/activate

# 2. Run unit tests (skills, deterministic math, Model Armor, HITL policy)
pytest -v tests/test_skills_and_math.py

# 3. Start Asterisk A2A & A2UI Backend (http://127.0.0.1:8001)
#    Agent Card: http://127.0.0.1:8001/.well-known/agent-card.json
python3 -m asterisk_agent.server

# 4. (Optional) Launch Google ADK Web Inspector
adk web .

# 5. Start Split-Screen Analyst Console (http://127.0.0.1:5173)
cd frontend && npm install && npm run dev
```

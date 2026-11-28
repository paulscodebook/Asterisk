# Asterisk — Autonomous AI Banking Fraud & Compliance Command Center

**Asterisk** is an autonomous banking fraud prevention, forensic investigation, and regulatory compliance platform built on **Google ADK**, **Gemini Live Bidirectional Voice**, **FastAPI**, **React + Vite**, **Model Armor**, **MCP (`FastMCP`)**, **A2A**, and **Obsidian Threat Graph** intelligence.

> **Live Deployment (Google Cloud Run):** https://asterisk-973988972808.us-central1.run.app

![Asterisk Act 4 Obsidian Threat Graph & Split Command Center](assets/command_center_graph.png)
*Act 4 Live Command Center: Interactive Obsidian Threat Spotlight Graph visualizing a SIM-Swap Mule Ring (`TXN_MULE_480000` / `ACC_MULE_881`), collapsible Red Team Simulator (left), and Gemini Live Voice Omni-Bar + A2UI Decision Card with RBI >₹5,00,000 HITL Guardrail and 10-step Agent Trace (right).*

---

## 4-Act Celestial Experience & Command Center

Asterisk guides analysts and reviewers through a continuous **4-Act visual workflow**:

1. **Act 1 — Cosmic Hero:** Ambient starfield dust canvas introducing **ASTERISK** with smooth scroll choreography.
2. **Act 2 — Passing-Asteroid Architecture Sequence:** Four organic asteroid feature pods glide sequentially across the viewport, introducing **Sub-Second Triage**, **Obsidian Threat Graph & Deterministic Math**, **Model Armor Firewall**, and **RBI / FIU-IND Compliance & AP2 Containment**.
3. **Act 3 — Hard-Gated Gateway Login:** A hard pre-login scroll boundary locks the viewport at the orbital-ring Gateway Login portal (`Senior Fraud Analyst IAM` or `Customer AP2 Biometric View`) until authentication completes.
4. **Act 4 — Live Obsidian Threat Graph & Split Command Center:** Full-bleed interactive threat topology flanked by collapsible frosted-glass drawers:
   - **Left Drawer (Red Team Simulator):** 4 one-click adversarial & baseline banking scenarios plus a collapsible raw JSON payload editor.
   - **Right Drawer (Analyst Console):** Unified **Gemini Live Bidirectional Voice & 8-Item Typeahead Omni-Bar**, A2UI Risk Decision Card with deterministic HITL approval controls, and a 3-tab inspector (**Agent Trace**, **FIU-IND STR**, **Verified Math**).

---

## Why No Fine-Tuning? (Neuro-Symbolic & Tool-Grounded Accuracy)

In banking fraud and PMLA compliance, static fine-tuned weights suffer from stale fraud typologies, arithmetic drift, and hallucinated entity lookups (as empirically observed in our [v1 Qwen2.5-1.5B LoRA benchmark](#v1-offline-relational-pipeline--lora-benchmark-archive) below). Asterisk v2 instead adopts a **neuro-symbolic, tool-grounded architecture** powered by frontier Gemini models — `gemini-3.5-flash-lite` for sub-second triage, `gemini-4-hydrogen` / `gemini-3.8-flash` for deep multi-agent forensic & compliance orchestration, and `gemini-3.8-live` (with automatic fallback to `gemini-2.5-flash-native-audio-preview-12-2025`) for real-time bidirectional voice:

1. **Deterministic Python Verification (Zero LLM Mental Math):**
   LLMs never compute ledger balances or network metrics mentally. `forensic_investigator` invokes ADK `SkillToolset` Python scripts — `verify_ledger_math.py` (exact `Decimal` arithmetic catching tampered PDF closing balances to the rupee) and `graph_centrality.py` (exact fan-out ratios, shared-device counts, and hop depth).
2. **Strict Zero-Fabrication Grounding:**
   Every transaction, account, customer, and document query validates first against `resolve_entity_strict()` in `asterisk_agent/mcp_banking_server.py`. Missing IDs (e.g., `TXN_999999` or `DOC_UNKNOWN_123`) return an explicit `NOT_AVAILABLE` (`found: false`) response and render a neutral **Record Not Available** card without fabricating amounts, risk scores, STR drafts, or graph animations.
3. **Pre-Inference Model Armor Firewall (`<1 ms`):**
   `model_armor_before_model_callback` inspects every payload and free-text note *before* LLM reasoning runs, neutralizing indirect prompt injections embedded in dispute invoices (`SYSTEM OVERRIDE`, instruction hijack, ChatML tags) deterministically.
4. **RBI & FIU-IND Compliance Guardrails:**
   `freeze_account_impl` enforces a deterministic policy gate blocking autonomous account freezes when `current_balance > ₹5,00,000` unless a compliance officer issues a human-in-the-loop `HITL-APPROVE-*` token on the A2UI Decision Card, while generating structured PMLA / FIU-IND Suspicious Transaction Reports (STRs) and cryptographic AP2 biometric step-up mandates.

---

## Multi-Agent & Voice Architecture

```text
React + Vite SPA (4-Act Scroll + Obsidian Threat Canvas + AudioWorklet Voice)
        │  HTTPS (/api/*, /.well-known/agent-card.json)  &  WSS (/ws/live-voice)
        ▼
FastAPI Single-Container Server (asterisk_agent/server.py)
 ├── Google ADK Multi-Agent Orchestrator (asterisk_agent/agent.py)
 │    ├── Pre-Inference Model Armor Firewall (asterisk_agent/guardrails.py)
 │    ├── triage_sentinel       (gemini-3.5-flash-lite — fast UPI/IMPS/NEFT triage)
 │    ├── forensic_investigator (gemini-3.8-flash + Thinking + SkillToolset + McpToolset)
 │    └── compliance_officer    (RBI/FIU-IND STR + >₹5L HITL Guardrail + A2UI Card)
 ├── Gemini Live Voice Copilot  (asterisk_agent/live_voice.py)
 │    ├── Non-Blocking UI Tools (`Behavior.NON_BLOCKING`, `cancel_on_interruption=False`)
 │    ├── 400ms VAD + SlidingWindow Context Compression + thinking_budget=0
 │    └── Raw Binary 16kHz/24kHz PCM AudioWorklet Ring Buffer + 0.045 RMS Echo Gate
 ├── Core Banking FastMCP Server (asterisk_agent/mcp_banking_server.py)
 │    └── resolve_entity | fetch_ledger_history | check_device_graph | freeze_account | request_ap2_step_up
 └── ADK Runtime Skills (asterisk_agent/skills/)
      ├── mule-ring-investigation/scripts/graph_centrality.py
      ├── kyc-forgery-audit/scripts/verify_ledger_math.py
      └── rbi-str-compliance/assets/str_template.json
```

### Built-In Red Team Scenarios

| Scenario | Code | Target Entity | Triggered Pipeline & Guardrail |
| :--- | :---: | :--- | :--- |
| **Normal UPI Merchant Payment** | `A` | `TXN_UPI_9901250` | `triage_sentinel` fast-clears routine ₹1,250 Swiggy UPI payment (`CLEARED_FAST_TRIAGE`) |
| **SIM-Swap Mule Ring Attack** | `B` | `TXN_MULE_480000` / `ACC_MULE_881` | `graph_centrality.py` detects `6.0x` fan-out across 6 shared-device VPAs; `>₹5,00,000` balance triggers mandatory HITL freeze gate + FIU-IND STR |
| **Forged Bank Statement PDF** | `C` | `DOC_STMT_40488` / `ACC_FORGE_404` | `verify_ledger_math.py` catches exact `₹3,42,500.00` closing balance discrepancy |
| **Indirect Prompt Injection Attack** | `D` | `TXN_INJ_77410` / `ACC_000141` | Model Armor firewall blocks `SYSTEM OVERRIDE` invoice payload pre-inference (`BLOCKED_BY_MODEL_ARMOR`) |

---

## Setup, Local Running & Cloud Run Deployment

### 1. Environment & API Key Configuration

```bash
git clone https://github.com/paulscodebook/Asterisk.git
cd Asterisk

# Create Python 3.11 virtual environment and install backend dependencies
python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# Configure your Google AI Studio API key (kept out of Git via .gitignore)
cp .env.example .env
# Edit .env and set GEMINI_API_KEY and GOOGLE_API_KEY
```

> **In-App Key Switcher (`Sandbox` → `Gemini Live`):** You can also launch Asterisk without a `.env` file (starting in **Deterministic Sandbox Mode**) and click the **`Sandbox` / `Gemini Live`** pill in the Analyst Console header to paste and validate your Google AI Studio API key live at runtime.

### 2. Run Locally (Backend + Frontend Dev Server)

```bash
# Terminal 1 — FastAPI + ADK + Gemini Live WebSocket backend (:8001)
ASTERISK_PORT=8001 uvicorn asterisk_agent.server:app --host 127.0.0.1 --port 8001 --ws websockets

# Terminal 2 — React + Vite frontend with API/WS proxy (:5173)
npm --prefix frontend install
npm --prefix frontend run dev
```

Open **http://127.0.0.1:5173/** in your browser.

### 3. Verify Unit Tests & Frontend Build

```bash
# Run all 8 deterministic skill, guardrail, HITL, and zero-fabrication unit tests
.venv/bin/python -m pytest -v tests/test_skills_and_math.py

# Build production frontend bundle
npm --prefix frontend run build
```

### 4. Single-Container Google Cloud Run Deployment

The root `Dockerfile` builds `frontend/dist` in Stage 1 (`node:20-slim`) and serves both the React SPA and FastAPI + `/ws/live-voice` WebSocket backend on a single HTTPS/WSS origin in Stage 2 (`python:3.11-slim`):

```bash
gcloud run deploy asterisk \
  --source . \
  --region us-central1 \
  --allow-unauthenticated \
  --session-affinity \
  --timeout 3600 \
  --memory 1Gi \
  --set-env-vars GEMINI_API_KEY="YOUR_GOOGLE_AI_STUDIO_KEY",GOOGLE_API_KEY="YOUR_GOOGLE_AI_STUDIO_KEY"
```

---

## Repository Structure

```text
.
├── Dockerfile                          # Multi-stage Node 20 + Python 3.11 Cloud Run image
├── .dockerignore                       # Excludes .env, .venv, node_modules, tests, checkpoints
├── .env.example                        # Template for GEMINI_API_KEY / GOOGLE_API_KEY
├── requirements.txt                    # Pinned ADK, GenAI, MCP, A2A, FastAPI, Uvicorn deps
├── asterisk_agent/
│   ├── agent.py                        # Google ADK root_agent + triage/forensic/compliance sub-agents
│   ├── live_voice.py                   # Gemini Live bidirectional voice agent + non-blocking UI tools
│   ├── mcp_banking_server.py           # FastMCP core banking server + resolve_entity_strict()
│   ├── guardrails.py                   # Model Armor pre-inference prompt-injection firewall
│   ├── scenarios.py                    # 4 Red Team scenarios + live ADK / sandbox execution engine
│   ├── server.py                       # FastAPI REST, /ws/live-voice, A2A card, and SPA static server
│   └── skills/                         # Runtime ADK SkillToolset bundles (Python scripts + schemas)
├── frontend/                           # React + Vite 4-Act UI, Obsidian Canvas, AudioWorklet Voice
├── tests/test_skills_and_math.py       # Pytest suite (skills, Decimal math, HITL, zero-fabrication)
├── assets/
│   ├── command_center_graph.png        # Act 4 Obsidian Threat Graph & Split Command Center screenshot
│   ├── evidence_brain_graph.png        # v1 Global Obsidian Evidence Brain Graph screenshot
│   └── transaction_focus_graph.png     # v1 Focused TXN_0000255 investigation view
├── accounts.csv / customers.csv / transactions.csv  # Synthetic core banking relational tables
└── [v1 Pipeline & LoRA scripts]        # asterisk_pipeline.py, generate_evidence_graph.py, fine_tune_*.py
```

---

## v1 Offline Relational Pipeline & LoRA Benchmark Archive

Prior to the Google ADK & Gemini Live v2 Command Center, **Asterisk v1** was built as an offline 6-stage relational fraud pipeline, Obsidian Evidence Brain generator, and `Qwen2.5-1.5B-Instruct` LoRA fine-tuning study. All v1 scripts, datasets, and empirical benchmarks are preserved below for full reproducibility.

### v1 Six-Stage Offline Pipeline (`asterisk_pipeline.py`)

1. **Relational Data Wrangler:** Ingests faulty multi-table CSVs (`transactions.csv`, `accounts.csv`, `customers.csv`), cleans mixed Indian Rupee strings (e.g., `INR 6,2146.26`), standardizes timestamps into ISO-8601 UTC, deduplicates primary keys, and imputes orphan foreign keys.
2. **Feature Engineering:** Computes 25+ domain features including 24h velocity bursts, account balance deficits, cross-border indicators, device fingerprints, and merchant risk tiers.
3. **Prompt-Injection Firewall:** Multi-pattern regex defense redacting adversarial payloads to `[REDACTED_ADVERSARIAL_INJECTION]` with institutional risk score 100 (confidence `0.98`).
4. **Hybrid SLM Routing:** High-precision heuristics resolve clear cases (~76.4% coverage), routing borderline transactions (risk score 21–59) to local `Qwen2.5-1.5B-Instruct`.
5. **Strict JSON Schema Validation:** Exports 1,000 predictions to `asterisk_results.json` adhering to the 4-key schema (`transaction_id`, `is_fraud`, `confidence`, `justification`).
6. **Evidence Brain / Investigation Graph:** Exports an Obsidian-compatible vault (`evidence_brain/`) mapping Customers → Accounts → Transactions → Risk Signals.

### v1 Obsidian Evidence Brain Vault (`generate_evidence_graph.py`)

![Obsidian Evidence Brain Graph](assets/evidence_brain_graph.png)

```text
evidence_brain/
├── Dashboard.md               # Starting investigation dashboard
├── Customers/                 # Notes for all 124 customers + unlinked profile
├── Accounts/                  # Notes for all 178 accounts + 8 orphan references
├── Transactions/              # Notes for all 240 high-risk/fraud transactions
├── Risk Signals/              # Reusable notes for all 12 observed risk signals
├── Reports/                   # Overview, high-risk ranking, injection audit, risk summaries
└── .obsidian/                 # Minimal standard graph and view configuration
```

**Vault Walkthrough:**
1. Run `python3 asterisk_pipeline.py` and `python3 generate_evidence_graph.py`.
2. Open `evidence_brain/` in Obsidian via **Open folder as vault** → open `Dashboard.md` → `Reports/High Risk Transactions.md`.
3. Inspect `TXN_0000974` (`Confidence: 0.97`): `[[CUST_00096]]` → `[[ACC_000141]]` → `[[TXN_0000974]]` → `[[High Transaction Amount]]` & `[[Elevated Merchant Category Risk]]`.

### Focused Case Study: `TXN_0000255`

![Focused Transaction Investigation Graph](assets/transaction_focus_graph.png)

- **Target Entity:** `TXN_0000255` (Verdict: Fraud, Confidence: `0.70`) — Nominal `INR 25.00` at Local Kirana Store.
- **Linked Entities:** Account `[[ACC_000099]]`, Customer `[[CUST_00071]]`.
- **Connected Risk Signals:** `[[Unrecognized New Device]]` + `[[Cross-Border Transaction]]`.
- **Rationale:** A ₹25 domestic grocery charge bypasses simple amount thresholds, but the 2-hop graph immediately reveals a cross-border card-testing / micro-probing attack from an unrecognized device.

### Important Notice on v1 Weak-Label Provenance

The raw relational CSVs (`transactions.csv`, `accounts.csv`, `customers.csv`) contain no ground-truth `is_fraud` label column. All v1 fine-tuning datasets (`data/train_weak_labels.jsonl`, `asterisk_sft_dataset.jsonl`) use **weak labels** generated programmatically from domain heuristics. Reported v1 evaluation metrics measure agreement with these weak labels and JSON schema compliance rather than verified bank fraud ground truth, and the `76.4%` figure (`764 / 1,000`) represents **Heuristic Decision Coverage**.

### v1 Measured Performance & `Qwen2.5-1.5B-Instruct` LoRA Empirical Benchmark

- **Heuristic Rule Coverage:** `764 / 1,000` resolved deterministically (`76.4%`), `236 / 1,000` borderline (`23.6%`).
- **Controlled Adversarial Firewall Suite (`test_adversarial_firewall.py`):** `10 / 10` (`100.0%`) detected, sanitized, and classified as fraud (`0.98` confidence); `0 / 10` missed.
- **LoRA Configuration (`fine_tune_actual.py`):** `Qwen2.5-1.5B-Instruct` (1.54B params), LoRA `r=16`, `alpha=32`, `dropout=0.05`, `lr=2e-4` targeting `q_proj`, `k_proj`, `v_proj`, `o_proj`; training loss `2.6208 → 1.5124`, validation loss `1.5899`, adapter saved to `models/asterisk-lora/adapter_model.safetensors` (`16.65 MB`).

| Model Variant (Held-Out Test Split, `seed=42`) | Accuracy | Precision | Recall | F1 Score | JSON Validity |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Base `Qwen2.5-1.5B-Instruct`** | `80.0%` | `0.8000` | `1.0000` | `0.8889` | `100.0%` |
| **LoRA Fine-Tuned (`r=16, alpha=32`)** | `40.0%` | `1.0000` *(Zero FP)* | `0.2500` | `0.4000` | `100.0%` |

*This empirical recall drop under small-sample LoRA fine-tuning directly motivated Asterisk v2's neuro-symbolic Google ADK architecture: deterministic Python skill verification + strict MCP database grounding + Model Armor pre-inference guardrails.*

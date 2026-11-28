"""
Asterisk Multi-Agent Orchestration (Google ADK).

Agent Hierarchy:
  root_agent (asterisk_orchestrator)
   ├── triage_sentinel       (gemini-flash-latest)        — sub-second UPI/IMPS/NEFT triage
   ├── forensic_investigator (gemini-3.1-pro-preview)     — deep multimodal + SkillToolset + McpToolset + Thinking
   └── compliance_officer    (gemini-3.1-pro-preview)     — RBI/FIU-IND STR compliance + HITL policy + A2UI cards

All LLM invocations are protected by `model_armor_before_model_callback`
from `asterisk_agent.guardrails`.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path
from typing import Any, List

from dotenv import load_dotenv
from google.adk.agents import LlmAgent
from google.adk.planners import BuiltInPlanner
from google.adk.skills import load_skill_from_dir
from google.adk.tools.mcp_tool.mcp_session_manager import StdioConnectionParams
from google.adk.tools.mcp_tool.mcp_toolset import McpToolset
from google.adk.tools.skill_toolset import SkillToolset
from google.genai import types
from mcp import StdioServerParameters

from .guardrails import model_armor_before_model_callback

PACKAGE_DIR = Path(__file__).resolve().parent
REPO_ROOT = PACKAGE_DIR.parent
SKILLS_DIR = PACKAGE_DIR / "skills"
MCP_SERVER_SCRIPT = PACKAGE_DIR / "mcp_banking_server.py"

# Load local .env and normalize GEMINI_API_KEY <-> GOOGLE_API_KEY for ADK + google-genai
load_dotenv(REPO_ROOT / ".env", override=False)
_env_key = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
if _env_key:
    os.environ["GEMINI_API_KEY"] = _env_key
    os.environ["GOOGLE_API_KEY"] = _env_key

# Model selection (configurable via env, defaulting to current Gemini Platform models)
FAST_TRIAGE_MODEL = os.environ.get("ASTERISK_TRIAGE_MODEL", "gemini-3.5-flash-lite")
PRO_INVESTIGATOR_MODEL = os.environ.get("ASTERISK_PRO_MODEL", "gemini-3.8-flash")


def load_asterisk_skills() -> List[Any]:
    """Load all 3 runtime banking domain skills using ADK's `load_skill_from_dir`."""
    skill_folders = [
        "mule-ring-investigation",
        "rbi-str-compliance",
        "kyc-forgery-audit",
    ]
    loaded = []
    for folder in skill_folders:
        skill_path = SKILLS_DIR / folder
        if skill_path.exists():
            loaded.append(load_skill_from_dir(skill_path))
    return loaded


def build_skill_toolset(skills: List[Any] | None = None) -> SkillToolset:
    """Attach runtime banking domain skills to ADK via SkillToolset."""
    loaded = skills if skills is not None else load_asterisk_skills()
    return SkillToolset(skills=loaded)


def build_banking_mcp_toolset() -> McpToolset:
    """Wire the local Core Banking FastMCP server into ADK via McpToolset."""
    return McpToolset(
        connection_params=StdioConnectionParams(
            server_params=StdioServerParameters(
                command=sys.executable,
                args=[str(MCP_SERVER_SCRIPT)],
            ),
            timeout=30.0,
        )
    )


# ─── Instantiate Shared Toolsets ─────────────────────────────────────────────

_loaded_skills = load_asterisk_skills()
banking_skill_toolset = build_skill_toolset(_loaded_skills)
banking_mcp_toolset = build_banking_mcp_toolset()


# ─── 1. Fast Triage Agent (`triage_sentinel`) ────────────────────────────────

triage_sentinel = LlmAgent(
    name="triage_sentinel",
    model=FAST_TRIAGE_MODEL,
    description=(
        "Fast sub-second triage sentinel evaluating incoming UPI, IMPS, and NEFT "
        "transactions against velocity baselines, device fingerprints, and geolocation shifts."
    ),
    instruction="""You are Asterisk's Fast Triage Sentinel for Indian digital banking (UPI/IMPS/NEFT).
Your job is to evaluate incoming transactions with sub-second precision:
1. Check amount against customer baseline, 24h velocity, new/shared device indicators, SIM-swap flags, and foreign/geolocation shifts.
2. If the transaction is clearly low-risk routine domestic spending (e.g., familiar device, low amount, no velocity burst, no document forgery or injection), clear it immediately with:
   - `triage_decision`: "CLEAR"
   - `risk_score`: integer 0-20
   - concise one-sentence justification
3. If ANY anomaly is detected (mule fan-out, SIM swap, shared device, forged bank statement/KYC document, or high velocity), escalate immediately to `forensic_investigator` with structured risk metadata (`triage_decision: "ESCALATE"`, `risk_score`, `anomaly_tags`).
Never perform complex multi-row ledger math mentally—delegate deep graph or statement math to `forensic_investigator`.""",
    before_model_callback=model_armor_before_model_callback,
    output_key="triage_result",
)


# ─── 2. Deep Multimodal Investigator (`forensic_investigator`) ───────────────

forensic_investigator = LlmAgent(
    name="forensic_investigator",
    model=PRO_INVESTIGATOR_MODEL,
    description=(
        "Deep multimodal forensic fraud investigator with Thinking enabled. "
        "Investigates mule rings, bank statement forgeries, and KYC anomalies using "
        "ADK SkillToolset deterministic Python scripts and Core Banking MCP tools."
    ),
    instruction="""You are Asterisk's Deep Forensic Fraud Investigator.
You are triggered ONLY on escalated high-risk cases.
Mandatory operating rules:
1. Load the appropriate banking domain skill via `SkillToolset`:
   - `mule-ring-investigation` for rapid UPI/IMPS fan-in/fan-out, SIM-swap, or shared-device cases.
   - `kyc-forgery-audit` for uploaded bank statements, loan dispute PDFs, invoices, or PAN/Aadhaar KYC checks.
2. Query Core Banking MCP tools (`fetch_ledger_history`, `check_device_graph`) to ground your investigation in actual account balances and device graphs.
3. ZERO LLM MENTAL MATH: Always run the deterministic Python verification scripts (`scripts/graph_centrality.py` or `scripts/verify_ledger_math.py`) via skill execution to obtain exact rupee discrepancies, fan-out ratios, and hop counts.
4. Store your verified findings cleanly and hand off to `compliance_officer` for RBI/FIU-IND STR drafting and policy-governed containment.""",
    planner=BuiltInPlanner(
        thinking_config=types.ThinkingConfig(
            include_thoughts=True,
            thinking_budget=2048,
        )
    ),
    tools=[banking_skill_toolset, banking_mcp_toolset],
    before_model_callback=model_armor_before_model_callback,
    output_key="forensic_findings",
)


# ─── 3. Governance & Containment Agent (`compliance_officer`) ────────────────

compliance_officer = LlmAgent(
    name="compliance_officer",
    model=PRO_INVESTIGATOR_MODEL,
    description=(
        "Banking compliance and containment governance agent. Enforces RBI/FIU-IND "
        "STR reporting rules, deterministic >INR 5,00,000 HITL freeze guardrails, "
        "and emits interactive A2UI Decision Cards."
    ),
    instruction="""You are Asterisk's Principal Compliance Officer & Containment Agent for Indian Banking.
Mandatory governance rules:
1. Load the `rbi-str-compliance` skill and its `assets/str_template.json` schema.
2. Enforce the deterministic policy guardrail: NEVER auto-freeze an account whose `current_balance > ₹5,00,000` (INR 500,000) without a valid human-in-the-loop `HITL-APPROVE-*` policy token. If balance > ₹5,00,000, set `hitl_approval_required: true` and recommend `PENDING_HITL_FREEZE` or `request_ap2_step_up`.
3. Draft a formal FIU-IND Suspicious Transaction Report (STR) citing exact verified math evidence from `forensic_findings`.
4. Emit a structured response containing BOTH concise human-readable reasoning AND an A2UI-compatible JSON block (`a2ui_card`) with interactive actions (`Approve Account Freeze`, `Trigger AP2 Biometric Verification`, `Mark False Positive`) plus a `verified_math` proof badge.""",
    tools=[banking_skill_toolset, banking_mcp_toolset],
    before_model_callback=model_armor_before_model_callback,
    output_key="compliance_decision",
)


# ─── Root Coordinator Agent (ADK Entrypoint) ─────────────────────────────────

STRICT_GROUNDING_RULE = (
    "CRITICAL GROUNDING RULE: Never invent, guess, or extrapolate transaction IDs, "
    "account balances, document contents, or customer records. Only report facts "
    "returned by your database/MCP lookup tools. If a tool returns NOT_AVAILABLE "
    "or found=false, state clearly and directly: 'That record/document is not "
    "available in the database' and do not generate an STR or risk score."
)

root_agent = LlmAgent(
    name="asterisk_orchestrator",
    model=FAST_TRIAGE_MODEL,
    description=(
        "Asterisk Autonomous Banking Fraud Prevention & Compliance Platform. "
        "Coordinates fast triage, deep forensic investigation, deterministic math "
        "verification, and RBI/FIU-IND compliance containment."
    ),
    instruction=f"""You are the Asterisk Autonomous Banking Fraud Orchestrator.
{STRICT_GROUNDING_RULE}
Route every incoming banking transaction, dispute, or KYC audit request cleanly:
1. First delegate to `triage_sentinel` for sub-second risk screening.
2. If `triage_sentinel` clears the transaction as routine low-risk, return the clearance summary immediately.
3. If `triage_sentinel` escalates an anomaly (mule ring, SIM swap, forged statement, or high-risk transfer), delegate to `forensic_investigator` for deterministic script verification and MCP graph checks, then delegate to `compliance_officer` to draft the FIU-IND STR and emit the A2UI Risk Decision Card.
4. Always preserve `verified_math` outputs and Model Armor security alerts verbatim.""",
    sub_agents=[triage_sentinel, forensic_investigator, compliance_officer],
    before_model_callback=model_armor_before_model_callback,
)

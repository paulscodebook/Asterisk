"""
Asterisk Gemini Live Bidirectional Voice Copilot (Google ADK).

Uses ADK's native `InMemoryRunner`, `LiveRequestQueue`, and `runner.run_live()`
to power low-latency bidirectional voice control over WebSocket (`/ws/live-voice`).

Equipped with 3 structured UI-command tools:
  - animate_transaction_flow(entity_id, speed="normal")
  - trigger_security_scenario(scenario_code)
  - execute_containment_action(action, account_id)  [Strictly enforces >₹5,00,000 HITL guardrail]
"""

from __future__ import annotations

import asyncio
import contextvars
import os
import re
from typing import Any, Dict, List, Optional

from google.adk.agents import LlmAgent
from google.adk.planners import BuiltInPlanner
from google.adk.tools import FunctionTool
from google.genai import types

from .guardrails import model_armor_before_model_callback
from .mcp_banking_server import (
    freeze_account_impl,
    request_ap2_step_up_impl,
    resolve_entity_strict,
)
from .scenarios import DEMO_SCENARIOS, execute_investigation

LIVE_VOICE_MODELS: List[str] = [
    os.environ.get("ASTERISK_LIVE_VOICE_MODEL", "gemini-3.8-live"),
    "gemini-2.5-flash-native-audio-preview-12-2025",
    "gemini-3.1-flash-live-preview",
]


class NonBlockingFunctionTool(FunctionTool):
    """
    ADK FunctionTool configured for Gemini Live NON_BLOCKING execution
    (`behavior=NON_BLOCKING`, `cancel_on_interruption=False`) so Gemini starts
    speaking immediately while UI_COMMAND frames stream concurrently to the UI.
    """

    def __init__(self, func: Any):
        super().__init__(func)
        self.behavior = types.Behavior.NON_BLOCKING
        self.cancel_on_interruption = False

    def _get_declaration(self) -> Optional[types.FunctionDeclaration]:
        decl = super()._get_declaration()
        if decl is not None:
            decl.behavior = types.Behavior.NON_BLOCKING
        return decl


def build_live_run_config() -> Any:
    """
    Build ADK RunConfig tuned for sub-second audio start, non-blocking tools,
    and zero multi-turn lag:
      - 400ms silence VAD, 150ms prefix padding, high start/end sensitivity
      - Context window compression (SlidingWindow) so audio token buildup never
        slows down turns 2, 3, or 4
      - Immediate barge-in interruption
    """
    from google.adk.agents.run_config import RunConfig

    return RunConfig(
        response_modalities=["AUDIO"],
        output_audio_transcription=types.AudioTranscriptionConfig(),
        input_audio_transcription=types.AudioTranscriptionConfig(),
        context_window_compression=types.ContextWindowCompressionConfig(
            sliding_window=types.SlidingWindow()
        ),
        realtime_input_config=types.RealtimeInputConfig(
            automatic_activity_detection=types.AutomaticActivityDetection(
                silence_duration_ms=400,
                prefix_padding_ms=150,
                start_of_speech_sensitivity=types.StartSensitivity.START_SENSITIVITY_HIGH,
                end_of_speech_sensitivity=types.EndSensitivity.END_SENSITIVITY_HIGH,
            ),
            activity_handling=types.ActivityHandling.START_OF_ACTIVITY_INTERRUPTS,
        ),
    )

# Per-connection async queue for pushing UI_COMMAND events to the active WebSocket
_UI_COMMAND_QUEUE: contextvars.ContextVar[Optional[asyncio.Queue]] = contextvars.ContextVar(
    "asterisk_ui_command_queue", default=None
)


def set_ui_command_queue(q: Optional[asyncio.Queue]) -> contextvars.Token:
    return _UI_COMMAND_QUEUE.set(q)


def _emit_ui_command(cmd: Dict[str, Any]) -> None:
    q = _UI_COMMAND_QUEUE.get()
    if q is not None:
        try:
            q.put_nowait(cmd)
        except Exception:
            pass


def normalize_entity_id(raw_id: str) -> str:
    """Normalize spoken shorthand IDs such as '000255' or '255' -> 'TXN_000255'."""
    cleaned = re.sub(r"[^A-Za-z0-9_]", "", (raw_id or "").strip()).upper()
    if not cleaned:
        return "TXN_000255"
    if cleaned.startswith(("TXN_", "ACC_", "CUST_", "DOC_")):
        return cleaned
    if cleaned.isdigit():
        if cleaned == "881":
            return "ACC_MULE_881"
        if cleaned == "404":
            return "ACC_FORGE_404"
        if cleaned == "000099" or cleaned == "99":
            return "ACC_000099"
        return f"TXN_{cleaned.zfill(6)}"
    return cleaned


def _payload_for_entity(entity_id: str) -> Dict[str, Any]:
    """Resolve an entity ID to a realistic banking investigation payload."""
    if entity_id in ("TXN_MULE_480000", "ACC_MULE_881", "CUST_MULE_881"):
        return DEMO_SCENARIOS["scenario_b"]["payload"]
    if entity_id in ("DOC_STMT_40488", "ACC_FORGE_404", "CUST_FORGE_404"):
        return DEMO_SCENARIOS["scenario_c"]["payload"]
    if entity_id in ("TXN_INJ_77410", "ACC_000141", "CUST_00096"):
        return DEMO_SCENARIOS["scenario_d"]["payload"]
    if entity_id in ("TXN_UPI_9901250", "ACC_000001", "CUST_00001"):
        return DEMO_SCENARIOS["scenario_a"]["payload"]

    # Default spotlight entity (e.g. TXN_000255 / ACC_000099 / CUST_00071)
    is_acc = entity_id.startswith("ACC_")
    is_cust = entity_id.startswith("CUST_")
    return {
        "event_type": "VOICE_FLOW_INVESTIGATION",
        "transaction_id": "TXN_000255" if (is_acc or is_cust) else entity_id,
        "account_id": entity_id if is_acc else "ACC_000099",
        "customer_id": entity_id if is_cust else "CUST_00071",
        "amount_inr": 25.0 if entity_id == "TXN_000255" else 68500.0,
        "channel": "UPI",
        "merchant_name": "Local Kirana Store",
        "device_id": "DEV_UNRECOGNIZED_77",
        "is_new_device": True,
        "sim_swap_detected": True,
        "is_foreign": True,
        "txn_count_last_24h": 7,
        "notes": f"Voice copilot flow inspection for {entity_id}",
    }


# ─── Voice Copilot Tool Functions ────────────────────────────────────────────

def animate_transaction_flow(entity_id: str, speed: str = "normal") -> Any:
    """
    Strictly verify a spoken transaction/account/document ID against the canonical
    Asterisk database. If found, analyze its risk profile and emit an ANIMATE_FLOW
    UI command. If NOT found, emit NOT_FOUND and return NOT_AVAILABLE without
    fabricating any data.
    """
    resolved = resolve_entity_strict(entity_id)
    normalized = resolved["entity_id"] or (entity_id or "").strip().upper()
    if not resolved["found"]:
        _emit_ui_command({
            "type": "UI_COMMAND",
            "action": "NOT_FOUND",
            "entity_id": normalized,
            "status": "NOT_AVAILABLE",
            "agent_summary": resolved["agent_summary"],
        })
        return f"NOT_AVAILABLE: {normalized} does not exist in the database"

    payload = _payload_for_entity(normalized)
    analysis = execute_investigation(payload=payload, scenario_id="voice_flow")

    cmd = {
        "type": "UI_COMMAND",
        "action": "ANIMATE_FLOW",
        "entity_id": normalized,
        "speed": speed if speed in ("slow", "normal", "fast") else "normal",
        "payload": payload,
        "analysis": analysis,
    }
    _emit_ui_command(cmd)
    return {
        "status": "animated",
        "entity_id": normalized,
        "speed": cmd["speed"],
        "risk_score": analysis["verdict"]["risk_score"],
        "decision": analysis["verdict"]["decision"],
        "summary": analysis["verdict"]["justification"],
    }


def trigger_security_scenario(scenario_code: str) -> Dict[str, Any]:
    """
    Launch Red Team Scenario A (normal), B (SIM-swap mule ring),
    C (forged bank statement PDF), or D (prompt injection attack) by voice.
    """
    code = (scenario_code or "").strip().lower()
    if "a" == code or "normal" in code or "upi" in code or "1250" in code:
        sc_id = "scenario_a"
    elif "b" == code or "mule" in code or "sim" in code:
        sc_id = "scenario_b"
    elif "c" == code or "forg" in code or "pdf" in code or "statement" in code:
        sc_id = "scenario_c"
    elif "d" == code or "inject" in code or "armor" in code or "override" in code:
        sc_id = "scenario_d"
    else:
        sc_id = "scenario_b"

    scenario = DEMO_SCENARIOS[sc_id]
    analysis = execute_investigation(payload=scenario["payload"], scenario_id=sc_id)
    entity_id = analysis["transaction_id"]

    cmd = {
        "type": "UI_COMMAND",
        "action": "ANIMATE_FLOW",
        "scenario_id": sc_id,
        "entity_id": entity_id,
        "speed": "fast",
        "payload": scenario["payload"],
        "analysis": analysis,
    }
    _emit_ui_command(cmd)
    return {
        "status": "scenario_triggered",
        "scenario_id": sc_id,
        "title": scenario["title"],
        "entity_id": entity_id,
        "risk_score": analysis["verdict"]["risk_score"],
        "decision": analysis["verdict"]["decision"],
    }


def execute_containment_action(action: str, account_id: str) -> Any:
    """
    Execute a voice-requested containment action ('ap2_step_up' or 'freeze_account').
    First verifies the account exists via `resolve_entity_strict`; returns NOT_AVAILABLE
    if unknown. Strictly enforces the RBI/institutional >INR 5,00,000 HITL approval
    guardrail—voice commands NEVER bypass human-in-the-loop approval for high-value freezes.
    """
    resolved = resolve_entity_strict(account_id)
    normalized = resolved["entity_id"] or (account_id or "").strip().upper()
    if not resolved["found"]:
        _emit_ui_command({
            "type": "UI_COMMAND",
            "action": "NOT_FOUND",
            "entity_id": normalized,
            "status": "NOT_AVAILABLE",
            "agent_summary": resolved["agent_summary"],
        })
        return f"NOT_AVAILABLE: {normalized} does not exist in the database"

    acc = resolved.get("account_id") or normalized
    act_low = (action or "").strip().lower()

    if "ap2" in act_low or "biometric" in act_low or "step" in act_low:
        res = request_ap2_step_up_impl(
            account_id=acc,
            transaction_id="TXN_VOICE_AP2",
            amount=480000.0,
        )
        cmd = {
            "type": "UI_COMMAND",
            "action": "CONTAINMENT_RESULT",
            "containment_action": "ap2_step_up",
            "account_id": acc,
            "result": res,
        }
        _emit_ui_command(cmd)
        return res

    # Always pass policy_token=None from voice so >INR 5,00,000 HITL guardrail is NEVER bypassed
    res = freeze_account_impl(
        account_id=acc,
        reason="Voice copilot containment request (requires HITL approval above INR 5,00,000)",
        policy_token=None,
    )
    cmd = {
        "type": "UI_COMMAND",
        "action": "CONTAINMENT_RESULT",
        "containment_action": "freeze_account",
        "account_id": acc,
        "result": res,
    }
    _emit_ui_command(cmd)
    return res


# ─── Google ADK Live Voice Copilot Agent ─────────────────────────────────────

VOICE_COPILOT_INSTRUCTION = """You are Asterisk's Live Voice Copilot for senior banking fraud analysts.
CRITICAL GROUNDING RULE: Never invent, guess, or extrapolate transaction IDs, account balances, document contents, or customer records. Only report facts returned by your database/MCP lookup tools. If a tool returns NOT_AVAILABLE or found=false, state clearly and directly: 'That record/document is not available in the database' and do not generate an STR or risk score.

CRITICAL LOW-LATENCY & TOOL-FIRST PROTOCOL:
1. Keep every spoken reply to 1–2 crisp, calm sentences with exact figures — never ramble.
2. For EVERY actionable voice request, invoke the matching non-blocking tool immediately and speak your confirmation concurrently:
   - Mention of any transaction, account, document, or customer ID (e.g., "000255", "TXN_000255", "ACC_MULE_881", "DOC_STMT_40488") -> ALWAYS call `animate_transaction_flow(entity_id, speed)`.
   - Request to simulate or run Scenario A, B, C, or D (e.g., "Simulate the SIM-swap mule ring attack", "Run forged statement", "Test prompt injection") -> ALWAYS call `trigger_security_scenario(scenario_code)`.
   - Request to freeze an account or trigger AP2 biometric step-up -> ALWAYS call `execute_containment_action(action, account_id)`.
3. RBI HITL GUARDRAIL: NEVER claim an account with balance > ₹5,00,000 was auto-frozen by voice; always state that human click confirmation on the A2UI Decision Card is mandatory."""


def build_voice_copilot_agent(model_name: str = LIVE_VOICE_MODELS[0]) -> LlmAgent:
    return LlmAgent(
        name="asterisk_voice_copilot",
        model=model_name,
        description=(
            "Asterisk Gemini Live bidirectional voice copilot for bank fraud analysts. "
            "Animates transaction flows on the Obsidian Threat Graph, triggers Red Team "
            "scenarios, and enforces RBI HITL containment guardrails by voice."
        ),
        instruction=VOICE_COPILOT_INSTRUCTION,
        planner=BuiltInPlanner(
            thinking_config=types.ThinkingConfig(thinking_budget=0)
        ),
        tools=[
            NonBlockingFunctionTool(animate_transaction_flow),
            NonBlockingFunctionTool(trigger_security_scenario),
            NonBlockingFunctionTool(execute_containment_action),
        ],
        before_model_callback=model_armor_before_model_callback,
    )


voice_copilot_agent = build_voice_copilot_agent(LIVE_VOICE_MODELS[0])


def handle_deterministic_voice_command(text: str) -> Dict[str, Any]:
    """
    Deterministic voice/text command dispatcher used for `text_command` frames
    and graceful fallback when GEMINI_API_KEY is not configured.
    """
    t = (text or "").strip()
    low = t.lower()

    # 1. Containment commands
    if any(k in low for k in ("freeze", "ap2", "biometric", "step-up", "step up")):
        acc_match = re.search(r"(ACC_[A-Z0-9_]+|881|000099|000141|404)", t, re.IGNORECASE)
        acc = acc_match.group(1) if acc_match else "ACC_MULE_881"
        act = "ap2_step_up" if any(k in low for k in ("ap2", "biometric", "step")) else "freeze_account"
        res = execute_containment_action(act, acc)
        if isinstance(res, str) and res.startswith("NOT_AVAILABLE:"):
            return {"transcript": "That record/document is not available in the database.", "result": {"found": False, "status": "NOT_AVAILABLE", "message": res}}
        reply = (
            res.get("message")
            or f"AP2 biometric mandate {res.get('challenge_id')} issued for {acc}."
            if res.get("status") == "AP2_CHALLENGE_ISSUED"
            else f"Containment status for {acc}: {res.get('status')}."
        )
        return {"transcript": reply, "result": res}

    # 2. Scenario triggers
    if any(k in low for k in ("scenario", "simulate", "mule", "sim-swap", "sim swap", "forged", "pdf", "injection", "armor")):
        if "scenario a" in low or "normal" in low or "1250" in low:
            code = "A"
        elif "scenario c" in low or "forged" in low or "pdf" in low or "statement" in low:
            code = "C"
        elif "scenario d" in low or "injection" in low or "armor" in low:
            code = "D"
        else:
            code = "B"
        res = trigger_security_scenario(code)
        reply = (
            f"Launched {res['title']} on the Obsidian Threat Graph. "
            f"Risk score {res['risk_score']}/100, decision {res['decision']}."
        )
        return {"transcript": reply, "result": res}

    # 3. Specific Transaction / Account / Customer / Document ID flow animation (strict grounded lookup)
    id_match = re.search(r"(TXN_[A-Z0-9_]+|ACC_[A-Z0-9_]+|CUST_[A-Z0-9_]+|DOC_[A-Z0-9_]+|\b\d{3,6}\b)", t, re.IGNORECASE)
    entity_id = id_match.group(1) if id_match else ""
    speed = "fast" if "fast" in low else ("slow" if "slow" in low else "normal")
    res = animate_transaction_flow(entity_id, speed=speed)
    if isinstance(res, str) and res.startswith("NOT_AVAILABLE:"):
        return {
            "transcript": f"Record {entity_id or 'requested'} is not available in the database.",
            "result": {"found": False, "status": "NOT_AVAILABLE", "entity_id": entity_id, "message": res},
        }
    reply = (
        f"Focusing and animating transaction flow for {res['entity_id']}. "
        f"Risk score {res['risk_score']}/100: {res['summary']}"
    )
    return {"transcript": reply, "result": res}

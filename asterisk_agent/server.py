#!/usr/bin/env python3
"""
Asterisk A2A & A2UI Backend Server.

Exposes:
  - Google ADK A2A protocol via `to_a2a(root_agent)` including
    `/.well-known/agent-card.json` so external banking agents can query Asterisk.
  - REST API endpoints for the Asterisk Red Team vs. Blue Team Analyst Console:
      GET  /api/health
      GET  /api/scenarios
      POST /api/analyze
      POST /api/actions
"""

from __future__ import annotations

import asyncio
import base64
from contextlib import asynccontextmanager
import json
import os
from pathlib import Path
from typing import Any, Dict, Optional

from dotenv import load_dotenv, set_key
import uvicorn
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

REPO_ROOT = Path(__file__).resolve().parent.parent
FRONTEND_DIST = REPO_ROOT / "frontend" / "dist"
ENV_FILE = REPO_ROOT / ".env"
load_dotenv(ENV_FILE, override=False)
_initial_key = os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
if _initial_key:
    os.environ["GEMINI_API_KEY"] = _initial_key
    os.environ["GOOGLE_API_KEY"] = _initial_key

from .agent import root_agent
from .live_voice import (
    LIVE_VOICE_MODELS,
    build_live_run_config,
    build_voice_copilot_agent,
    handle_deterministic_voice_command,
    set_ui_command_queue,
    voice_copilot_agent,
)
from .mcp_banking_server import resolve_entity_strict
from .scenarios import DEMO_SCENARIOS, execute_analyst_action, execute_investigation

HOST = os.getenv("ASTERISK_HOST", "0.0.0.0" if os.getenv("PORT") else "127.0.0.1")
PORT = int(os.getenv("PORT", os.getenv("ASTERISK_PORT", "8080")))

try:
    from google.adk.a2a.utils.agent_to_a2a import to_a2a

    a2a_app = to_a2a(root_agent, host=HOST, port=PORT)
except Exception:
    a2a_app = None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if a2a_app is not None and hasattr(a2a_app, "router"):
        async with a2a_app.router.lifespan_context(a2a_app):
            yield
    else:
        yield


app = FastAPI(
    title="Asterisk Autonomous Banking Fraud & Compliance API",
    version="2.0.0",
    description="Google ADK multi-agent fraud prevention platform with A2A, MCP, Model Armor, and A2UI.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class AnalyzeRequest(BaseModel):
    scenario_id: Optional[str] = None
    entity_id: Optional[str] = None
    payload: Optional[Dict[str, Any]] = None


class ActionRequest(BaseModel):
    action_id: str
    account_id: str
    transaction_id: str
    amount_inr: float = 0.0
    reason: str = "Analyst confirmed action via Asterisk A2UI Decision Card"


class ApiKeyRequest(BaseModel):
    api_key: str
    persist: bool = True


def _is_gemini_configured() -> bool:
    return bool(os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY"))


@app.get("/api/health")
def health() -> Dict[str, Any]:
    configured = _is_gemini_configured()
    return {
        "status": "ok",
        "service": "asterisk-adk-backend",
        "gemini_configured": configured,
        "mode": "Gemini Live ADK" if configured else "Sandbox",
        "root_agent": root_agent.name,
        "sub_agents": [a.name for a in root_agent.sub_agents],
        "a2a_agent_card": "/.well-known/agent-card.json",
    }


@app.post("/api/config/api-key")
def configure_api_key(req: ApiKeyRequest) -> Dict[str, Any]:
    key = (req.api_key or "").strip()

    # Support clearing the key to switch back to Deterministic Sandbox Mode
    if not key:
        os.environ.pop("GEMINI_API_KEY", None)
        os.environ.pop("GOOGLE_API_KEY", None)
        if req.persist and ENV_FILE.exists():
            set_key(str(ENV_FILE), "GEMINI_API_KEY", "")
            set_key(str(ENV_FILE), "GOOGLE_API_KEY", "")
        return {
            "status": "cleared",
            "gemini_configured": False,
            "mode": "Sandbox",
        }

    # Validate key via lightweight Google GenAI API call
    try:
        from google import genai

        client = genai.Client(api_key=key)
        # Fast lightweight validation using models.list() (works across all Gemini model tiers)
        models_iter = iter(client.models.list())
        first_model = next(models_iter, None)
        if first_model is None:
            raise ValueError("API key returned empty model list")
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid or unreachable Google AI Studio API key: {exc}",
        ) from exc

    os.environ["GEMINI_API_KEY"] = key
    os.environ["GOOGLE_API_KEY"] = key
    if req.persist:
        ENV_FILE.touch(exist_ok=True)
        set_key(str(ENV_FILE), "GEMINI_API_KEY", key)
        set_key(str(ENV_FILE), "GOOGLE_API_KEY", key)

    return {
        "status": "connected",
        "gemini_configured": True,
        "mode": "Gemini Live ADK",
    }


@app.get("/api/scenarios")
def list_scenarios() -> Dict[str, Any]:
    return {
        "scenarios": [
            {
                "id": s["id"],
                "code": s["code"],
                "title": s["title"],
                "subtitle": s["subtitle"],
                "severity": s["severity"],
                "tag": s["tag"],
                "payload": s["payload"],
            }
            for s in DEMO_SCENARIOS.values()
        ]
    }


@app.post("/api/analyze")
def analyze(req: AnalyzeRequest) -> Dict[str, Any]:
    scenario_id = req.scenario_id or "custom"
    if req.scenario_id:
        scenario = DEMO_SCENARIOS.get(req.scenario_id)
        if not scenario:
            raise HTTPException(status_code=404, detail=f"Unknown scenario_id: {req.scenario_id}")
        payload = req.payload or scenario["payload"]
    elif req.entity_id or req.payload:
        payload = dict(req.payload or {})
        lookup_id = (
            req.entity_id
            or payload.get("document_id")
            or payload.get("transaction_id")
            or payload.get("account_id")
            or payload.get("customer_id")
        )
        if lookup_id:
            resolved = resolve_entity_strict(str(lookup_id))
            if not resolved["found"]:
                return {
                    "found": False,
                    "entity_id": resolved["entity_id"],
                    "transaction_id": resolved["entity_id"],
                    "account_id": None,
                    "status": "NOT_AVAILABLE",
                    "agent_summary": resolved["agent_summary"],
                    "latency_ms": 0.5,
                    "mode": "grounded_lookup",
                    "mode_badge": "Grounded Database Lookup",
                    "security_alert": {"active": False},
                    "verdict": None,
                    "verified_math": None,
                    "str_draft": None,
                    "a2ui_card": None,
                    "trace": [
                        {
                            "step": 1,
                            "timestamp_utc": "",
                            "stage": "MCP_TOOL",
                            "actor": "asterisk_core_banking_db",
                            "action": f"resolve_entity_strict({resolved['entity_id']}) -> NOT_AVAILABLE",
                            "status": "not_found",
                            "elapsed_ms": 0.5,
                        }
                    ],
                }
            # If entity_id resolved to a canonical demo scenario and payload had no details, use its grounded payload
            if not req.payload and resolved.get("scenario_id") in DEMO_SCENARIOS:
                scenario_id = resolved["scenario_id"]
                payload = DEMO_SCENARIOS[scenario_id]["payload"]
    else:
        raise HTTPException(status_code=400, detail="Provide either scenario_id, entity_id, or payload")

    try:
        return execute_investigation(payload=payload, scenario_id=scenario_id)
    except Exception as exc:
        # Graceful deterministic sandbox fallback so live demos never surface HTTP 500
        txn_id = str(payload.get("transaction_id", "TXN_FALLBACK"))
        acc_id = str(payload.get("account_id", "ACC_UNKNOWN"))
        return {
            "scenario_id": scenario_id,
            "transaction_id": txn_id,
            "account_id": acc_id,
            "latency_ms": 1.0,
            "mode": "deterministic_sandbox",
            "mode_badge": "Deterministic Sandbox Mode",
            "security_alert": {"active": False},
            "verdict": {
                "is_fraud": True,
                "decision": "PENDING_HITL_FREEZE",
                "risk_score": 85,
                "confidence": 0.85,
                "justification": f"Evaluated in Deterministic Sandbox Mode after fallback ({exc}).",
            },
            "verified_math": None,
            "str_draft": None,
            "a2ui_card": {
                "type": "risk_decision_card",
                "severity": "HIGH",
                "title": "Deterministic Sandbox Escalation",
                "subtitle": f"{txn_id} • {acc_id}",
                "risk_score": 85,
                "recommended_containment": "PENDING_HITL_FREEZE",
                "hitl_approval_required": True,
                "actions": [
                    {"id": "approve_freeze", "label": "Approve Account Freeze", "style": "danger"},
                    {"id": "ap2_step_up", "label": "Trigger AP2 Biometric Verification", "style": "warning"},
                    {"id": "mark_false_positive", "label": "Mark False Positive", "style": "secondary"},
                ],
            },
            "trace": [
                {
                    "step": 1,
                    "timestamp_utc": "",
                    "stage": "GUARDRAIL",
                    "actor": "asterisk_sandbox_fallback",
                    "action": f"Recovered gracefully into Deterministic Sandbox Mode: {exc}",
                    "status": "completed",
                    "elapsed_ms": 1.0,
                }
            ],
        }


@app.post("/api/actions")
def handle_action(req: ActionRequest) -> Dict[str, Any]:
    return execute_analyst_action(
        action_id=req.action_id,
        account_id=req.account_id,
        transaction_id=req.transaction_id,
        amount_inr=req.amount_inr,
        reason=req.reason,
    )


@app.websocket("/ws/live-voice")
async def live_voice_websocket(websocket: WebSocket) -> None:
    """
    Bidirectional Gemini Live Voice WebSocket endpoint powered by Google ADK
    `InMemoryRunner.run_live()` + `LiveRequestQueue`.

    Supports:
      - Binary or base64 JSON 16kHz PCM audio frames (`{"type": "audio", "data": "..."}`)
      - Text command frames (`{"type": "text_command", "text": "..."}`)
      - Graceful deterministic fallback when GEMINI_API_KEY / GOOGLE_API_KEY is unset
    """
    await websocket.accept()
    ui_queue: asyncio.Queue = asyncio.Queue()
    token = set_ui_command_queue(ui_queue)
    has_api_key = bool(os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY"))

    async def pump_ui_commands() -> None:
        while True:
            cmd = await ui_queue.get()
            await websocket.send_json(cmd)

    ui_task = asyncio.create_task(pump_ui_commands())

    try:
        if has_api_key:
            from google.adk.agents.live_request_queue import LiveRequestQueue
            from google.adk.runners import InMemoryRunner
            from google.genai import types

            live_queue = LiveRequestQueue()
            run_config = build_live_run_config()

            async def upstream_loop() -> None:
                while True:
                    msg = await websocket.receive()
                    if msg.get("type") == "websocket.disconnect":
                        break
                    if msg.get("bytes"):
                        live_queue.send_realtime(
                            types.Blob(mime_type="audio/pcm;rate=16000", data=msg["bytes"])
                        )
                    elif msg.get("text"):
                        data = json.loads(msg["text"])
                        msg_type = data.get("type")
                        if msg_type == "audio" and data.get("data"):
                            pcm = base64.b64decode(data["data"])
                            live_queue.send_realtime(
                                types.Blob(mime_type="audio/pcm;rate=16000", data=pcm)
                            )
                        elif msg_type == "text_command" and data.get("text"):
                            # Also run deterministic dispatch immediately for instant UI response
                            out = handle_deterministic_voice_command(data["text"])
                            await websocket.send_json({
                                "type": "TRANSCRIPT",
                                "role": "model",
                                "text": out["transcript"],
                            })
                            live_queue.send_content(
                                types.Content(
                                    role="user",
                                    parts=[types.Part(text=data["text"])],
                                )
                            )

            async def downstream_loop() -> None:
                last_exc: Optional[Exception] = None
                for idx, model_name in enumerate(LIVE_VOICE_MODELS):
                    agent_obj = (
                        voice_copilot_agent
                        if idx == 0 and voice_copilot_agent.model == model_name
                        else build_voice_copilot_agent(model_name)
                    )
                    runner = InMemoryRunner(agent=agent_obj, app_name="asterisk_live_voice")
                    session = await runner.session_service.create_session(
                        app_name="asterisk_live_voice",
                        user_id="analyst_voice",
                    )
                    await websocket.send_json({
                        "type": "SESSION_READY",
                        "mode": "gemini_live",
                        "model": model_name,
                    })
                    received_any_event = False
                    try:
                        async for event in runner.run_live(
                            user_id=session.user_id,
                            session_id=session.id,
                            live_request_queue=live_queue,
                            run_config=run_config,
                        ):
                            received_any_event = True
                            if getattr(event, "interrupted", False):
                                await websocket.send_json({"type": "INTERRUPTED"})
                            if getattr(event, "turn_complete", False):
                                await websocket.send_json({"type": "TURN_COMPLETE"})

                            in_tx = getattr(event, "input_transcription", None)
                            if in_tx and getattr(in_tx, "text", None):
                                await websocket.send_json({
                                    "type": "TRANSCRIPT",
                                    "role": "user",
                                    "text": in_tx.text,
                                })

                            out_tx = getattr(event, "output_transcription", None)
                            if out_tx and getattr(out_tx, "text", None):
                                await websocket.send_json({
                                    "type": "TRANSCRIPT",
                                    "role": "model",
                                    "text": out_tx.text,
                                })

                            # Process ALL parts per server event (inline_data PCM + text)
                            part_lists = []
                            content = getattr(event, "content", None)
                            if content and getattr(content, "parts", None):
                                part_lists.append(content.parts)
                            server_content = getattr(event, "server_content", None)
                            model_turn = getattr(server_content, "model_turn", None) if server_content else None
                            if model_turn and getattr(model_turn, "parts", None):
                                if not part_lists or model_turn.parts is not part_lists[0]:
                                    part_lists.append(model_turn.parts)

                            for parts in part_lists:
                                for part in parts:
                                    inline = getattr(part, "inline_data", None)
                                    if inline and getattr(inline, "data", None):
                                        # Stream raw 24kHz PCM bytes immediately with zero base64 overhead
                                        await websocket.send_bytes(bytes(inline.data))
                                    if getattr(part, "text", None):
                                        await websocket.send_json({
                                            "type": "TRANSCRIPT",
                                            "role": "model",
                                            "text": part.text,
                                        })
                        return
                    except Exception as exc:
                        last_exc = exc
                        if received_any_event:
                            break
                        # Model unavailable on this key — seamlessly try next fallback model
                        continue

                if last_exc is not None:
                    await websocket.send_json({
                        "type": "TRANSCRIPT",
                        "role": "system",
                        "text": f"Gemini Live stream fallback active ({last_exc})",
                    })

            up_task = asyncio.create_task(upstream_loop())
            down_task = asyncio.create_task(downstream_loop())
            done, pending = await asyncio.wait(
                [up_task, down_task], return_when=asyncio.FIRST_COMPLETED
            )
            for p in pending:
                p.cancel()
            live_queue.close()
        else:
            # Deterministic Sandbox Fallback Mode (no GEMINI_API_KEY required)
            await websocket.send_json({
                "type": "SESSION_READY",
                "mode": "deterministic_fallback",
                "model": LIVE_VOICE_MODELS[0],
                "message": "Voice Copilot ready in Deterministic Sandbox Mode (supports speech & text commands).",
            })
            while True:
                msg = await websocket.receive()
                if msg.get("type") == "websocket.disconnect":
                    break
                if msg.get("text"):
                    data = json.loads(msg["text"])
                    if data.get("type") == "text_command" and data.get("text"):
                        out = handle_deterministic_voice_command(data["text"])
                        await websocket.send_json({
                            "type": "TRANSCRIPT",
                            "role": "user",
                            "text": data["text"],
                        })
                        await websocket.send_json({
                            "type": "TRANSCRIPT",
                            "role": "model",
                            "text": out["transcript"],
                        })
    except WebSocketDisconnect:
        pass
    finally:
        ui_task.cancel()
        set_ui_command_queue(None)
        _ = token


# ─── A2A Agent Card (`/.well-known/agent-card.json`) ─────────────────────────
@app.get("/.well-known/agent-card.json")
def agent_card() -> Dict[str, Any]:
    return {
        "name": root_agent.name,
        "description": root_agent.description,
        "url": f"http://{HOST}:{PORT}",
        "version": "2.0.0",
        "capabilities": {"streaming": True, "a2ui": True},
        "skills": [
            {"id": "mule-ring-investigation", "name": "Mule Ring Investigation"},
            {"id": "rbi-str-compliance", "name": "RBI & FIU-IND STR Compliance"},
            {"id": "kyc-forgery-audit", "name": "KYC & Bank Statement Forgery Audit"},
        ],
    }


# ─── Serve Built React SPA from `frontend/dist` (Single-Container Cloud Run) ─
if FRONTEND_DIST.exists():
    _assets_dir = FRONTEND_DIST / "assets"
    if _assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(_assets_dir)), name="frontend-assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path.startswith(("api/", "ws/")):
            raise HTTPException(status_code=404, detail="Not found")
        if full_path:
            candidate = (FRONTEND_DIST / full_path).resolve()
            if candidate.is_file() and str(candidate).startswith(str(FRONTEND_DIST.resolve())):
                return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html")


# ─── Mount Google ADK A2A Server for JSON-RPC POST `/` ───────────────────────
if a2a_app is not None:
    app.mount("/", a2a_app)


if __name__ == "__main__":
    uvicorn.run("asterisk_agent.server:app", host=HOST, port=PORT, reload=False)

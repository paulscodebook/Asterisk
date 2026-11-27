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

from contextlib import asynccontextmanager
import os
from typing import Any, Dict, Optional

import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from .agent import root_agent
from .scenarios import DEMO_SCENARIOS, execute_analyst_action, execute_investigation

HOST = os.environ.get("ASTERISK_HOST", "127.0.0.1")
PORT = int(os.environ.get("ASTERISK_PORT", "8001"))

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
    payload: Optional[Dict[str, Any]] = None


class ActionRequest(BaseModel):
    action_id: str
    account_id: str
    transaction_id: str
    amount_inr: float = 0.0
    reason: str = "Analyst confirmed action via Asterisk A2UI Decision Card"


@app.get("/api/health")
def health() -> Dict[str, Any]:
    return {
        "status": "ok",
        "service": "asterisk-adk-backend",
        "root_agent": root_agent.name,
        "sub_agents": [a.name for a in root_agent.sub_agents],
        "a2a_agent_card": "/.well-known/agent-card.json",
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
    if req.scenario_id:
        scenario = DEMO_SCENARIOS.get(req.scenario_id)
        if not scenario:
            raise HTTPException(status_code=404, detail=f"Unknown scenario_id: {req.scenario_id}")
        payload = req.payload or scenario["payload"]
        return execute_investigation(payload=payload, scenario_id=req.scenario_id)

    if not req.payload:
        raise HTTPException(status_code=400, detail="Provide either scenario_id or payload")

    return execute_investigation(payload=req.payload, scenario_id="custom")


@app.post("/api/actions")
def handle_action(req: ActionRequest) -> Dict[str, Any]:
    return execute_analyst_action(
        action_id=req.action_id,
        account_id=req.account_id,
        transaction_id=req.transaction_id,
        amount_inr=req.amount_inr,
        reason=req.reason,
    )


# ─── Mount Google ADK A2A Server (`/.well-known/agent-card.json`) ────────────
if a2a_app is not None:
    app.mount("/", a2a_app)
else:
    @app.get("/.well-known/agent-card.json")
    def fallback_agent_card() -> Dict[str, Any]:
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


if __name__ == "__main__":
    uvicorn.run("asterisk_agent.server:app", host=HOST, port=PORT, reload=False)

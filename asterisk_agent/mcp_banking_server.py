#!/usr/bin/env python3
"""
Asterisk Core Banking MCP Server (FastMCP).

Backed by the repository's synthetic banking datasets (`transactions.csv`,
`accounts.csv`, `customers.csv`) plus live in-memory containment state.

Exposed MCP Tools:
  - fetch_ledger_history(account_id, days)
  - check_device_graph(account_id, device_id)
  - freeze_account(account_id, reason, policy_token)
  - request_ap2_step_up(account_id, transaction_id, amount)
"""

from __future__ import annotations

import csv
import hashlib
import secrets
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

try:
    from mcp.server.mcpserver import MCPServer as FastMCP
except ImportError:
    from mcp.server.fastmcp import FastMCP

REPO_ROOT = Path(__file__).resolve().parent.parent
TXN_CSV = REPO_ROOT / "transactions.csv"
ACC_CSV = REPO_ROOT / "accounts.csv"
CUST_CSV = REPO_ROOT / "customers.csv"

HIGH_VALUE_HITL_THRESHOLD_INR = 500_000.00

# In-memory banking state overlaid on CSV records
_FROZEN_ACCOUNTS: Dict[str, Dict[str, Any]] = {}
_AP2_CHALLENGES: Dict[str, Dict[str, Any]] = {}
_SYNTHETIC_ACCOUNTS: Dict[str, Dict[str, Any]] = {
    "ACC_MULE_881": {
        "account_id": "ACC_MULE_881",
        "customer_id": "CUST_MULE_881",
        "account_type": "SAVINGS",
        "account_status": "ACTIVE",
        "current_balance": 625000.00,
        "account_tier": "PREMIUM",
        "branch_city": "Mumbai",
        "num_linked_devices": 4,
    },
    "ACC_FORGE_404": {
        "account_id": "ACC_FORGE_404",
        "customer_id": "CUST_FORGE_404",
        "account_type": "CURRENT",
        "account_status": "ACTIVE",
        "current_balance": 142500.00,
        "account_tier": "GOLD",
        "branch_city": "Bengaluru",
        "num_linked_devices": 1,
    },
}


def _safe_float(val: Any, default: float = 0.0) -> float:
    if val is None or val == "":
        return default
    try:
        cleaned = str(val).replace("INR", "").replace(",", "").strip()
        return float(cleaned)
    except ValueError:
        return default


def _load_accounts() -> Dict[str, Dict[str, Any]]:
    accounts = dict(_SYNTHETIC_ACCOUNTS)
    if ACC_CSV.exists():
        with open(ACC_CSV, newline="", encoding="utf-8", errors="ignore") as f:
            for row in csv.DictReader(f):
                aid = (row.get("account_id") or "").strip()
                if aid and aid not in accounts:
                    row["current_balance"] = _safe_float(row.get("current_balance"))
                    accounts[aid] = row
    return accounts


def _load_transactions() -> List[Dict[str, Any]]:
    rows: List[Dict[str, Any]] = []
    if TXN_CSV.exists():
        with open(TXN_CSV, newline="", encoding="utf-8", errors="ignore") as f:
            for row in csv.DictReader(f):
                row["amount_numeric"] = _safe_float(row.get("amount"))
                rows.append(row)
    return rows


def fetch_ledger_history_impl(account_id: str, days: int = 30) -> Dict[str, Any]:
    """Fetch account profile and recent transaction ledger from core banking tables."""
    accounts = _load_accounts()
    txns = _load_transactions()
    acc = accounts.get(account_id)
    matched = [t for t in txns if (t.get("account_id") or "").strip() == account_id]
    matched.sort(key=lambda t: t.get("transaction_timestamp") or "", reverse=True)

    return {
        "status": "ok",
        "account_id": account_id,
        "lookback_days": days,
        "account_found": acc is not None,
        "account_status": (
            "FROZEN"
            if account_id in _FROZEN_ACCOUNTS
            else (acc.get("account_status", "UNKNOWN") if acc else "UNKNOWN")
        ),
        "current_balance_inr": acc.get("current_balance", 0.0) if acc else 0.0,
        "account_tier": acc.get("account_tier", "UNKNOWN") if acc else "UNKNOWN",
        "hitl_freeze_guardrail_applies": (
            (acc.get("current_balance", 0.0) if acc else 0.0) > HIGH_VALUE_HITL_THRESHOLD_INR
        ),
        "transaction_count": len(matched),
        "recent_transactions": [
            {
                "transaction_id": t.get("transaction_id"),
                "timestamp": t.get("transaction_timestamp"),
                "amount_inr": t.get("amount_numeric"),
                "channel": t.get("channel"),
                "merchant_name": t.get("merchant_name"),
                "merchant_category": t.get("merchant_category"),
                "device_id": t.get("device_id"),
                "is_foreign": t.get("is_foreign_transaction"),
                "balance_after_txn": _safe_float(t.get("balance_after_txn")),
            }
            for t in matched[:15]
        ],
    }


def check_device_graph_impl(account_id: str, device_id: str) -> Dict[str, Any]:
    """Inspect all accounts and transactions sharing a hardware device fingerprint."""
    txns = _load_transactions()
    linked_accounts = set()
    linked_txns = []
    for t in txns:
        if (t.get("device_id") or "").strip() == device_id:
            aid = (t.get("account_id") or "").strip()
            if aid:
                linked_accounts.add(aid)
            linked_txns.append(t.get("transaction_id"))

    # Demo mule device enrichment for Scenario B
    if device_id == "DEV_MULE_SIMSWAP_99":
        linked_accounts.update({
            account_id,
            "vpa_mule_alpha@okaxis",
            "vpa_mule_beta@okicici",
            "vpa_mule_gamma@ybl",
            "vpa_mule_delta@okhdfcbank",
            "vpa_mule_epsilon@paytm",
            "vpa_mule_zeta@ibl",
        })

    return {
        "status": "ok",
        "account_id": account_id,
        "device_id": device_id,
        "shared_entity_count": len(linked_accounts),
        "linked_entities": sorted(linked_accounts),
        "observed_transaction_count": len(linked_txns),
        "risk_classification": (
            "CRITICAL_MULE_DEVICE"
            if len(linked_accounts) >= 3
            else ("ELEVATED_SHARED_DEVICE" if len(linked_accounts) == 2 else "NORMAL")
        ),
    }


def freeze_account_impl(
    account_id: str,
    reason: str,
    policy_token: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Freeze an account with deterministic RBI/institutional HITL policy enforcement.
    Accounts with balance > INR 5,00,000 require an explicit human-in-the-loop policy_token.
    """
    accounts = _load_accounts()
    acc = accounts.get(account_id)
    balance = acc.get("current_balance", 0.0) if acc else 0.0

    if balance > HIGH_VALUE_HITL_THRESHOLD_INR:
        valid_token = bool(
            policy_token
            and policy_token.startswith("HITL-APPROVE-")
            and len(policy_token) >= 16
        )
        if not valid_token:
            return {
                "status": "POLICY_BLOCKED_HITL_REQUIRED",
                "account_id": account_id,
                "current_balance_inr": balance,
                "threshold_inr": HIGH_VALUE_HITL_THRESHOLD_INR,
                "frozen": False,
                "message": (
                    f"Deterministic policy guardrail blocked autonomous freeze: "
                    f"Account {account_id} holds INR {balance:,.2f} (> INR 5,00,000.00). "
                    f"Human compliance officer approval with a valid HITL-APPROVE-* policy_token is required."
                ),
            }

    record = {
        "account_id": account_id,
        "frozen": True,
        "reason": reason,
        "policy_token": policy_token or "AUTO_POLICY_UNDER_5L",
        "current_balance_inr": balance,
        "timestamp_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    _FROZEN_ACCOUNTS[account_id] = record
    return {"status": "FROZEN", **record}


def request_ap2_step_up_impl(
    account_id: str,
    transaction_id: str,
    amount: float,
) -> Dict[str, Any]:
    """Issue a cryptographic AP2 (Agent Payments Protocol) biometric step-up mandate challenge."""
    nonce = secrets.token_hex(12)
    mandate_hash = hashlib.sha256(
        f"{account_id}:{transaction_id}:{amount:.2f}:{nonce}".encode("utf-8")
    ).hexdigest()[:24]
    challenge_id = f"AP2-CHAL-{mandate_hash[:10].upper()}"

    challenge = {
        "status": "AP2_CHALLENGE_ISSUED",
        "challenge_id": challenge_id,
        "protocol": "AP2-Biometric-Mandate-v1",
        "account_id": account_id,
        "transaction_id": transaction_id,
        "amount_inr": round(float(amount), 2),
        "mandate_digest_sha256": mandate_hash,
        "verification_methods": ["FIDO2_BIOMETRIC", "NPCI_UPI_PIN_HARDWARE_ATTESTATION"],
        "expires_in_seconds": 180,
        "issued_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    _AP2_CHALLENGES[challenge_id] = challenge
    return challenge


# ─── FastMCP Server Definition ───────────────────────────────────────────────

mcp = FastMCP("asterisk-core-banking")


@mcp.tool()
def fetch_ledger_history(account_id: str, days: int = 30) -> Dict[str, Any]:
    """Fetch recent ledger history and account balance metadata from core banking."""
    return fetch_ledger_history_impl(account_id=account_id, days=days)


@mcp.tool()
def check_device_graph(account_id: str, device_id: str) -> Dict[str, Any]:
    """Check shared-device entity graph for mule-ring or account-takeover overlap."""
    return check_device_graph_impl(account_id=account_id, device_id=device_id)


@mcp.tool()
def freeze_account(
    account_id: str,
    reason: str,
    policy_token: str = "",
) -> Dict[str, Any]:
    """
    Freeze a banking account. Enforces deterministic policy guardrail:
    accounts with balance > INR 5,00,000 require a valid HITL-APPROVE-* policy_token.
    """
    return freeze_account_impl(
        account_id=account_id,
        reason=reason,
        policy_token=policy_token or None,
    )


@mcp.tool()
def request_ap2_step_up(
    account_id: str,
    transaction_id: str,
    amount: float,
) -> Dict[str, Any]:
    """Trigger a cryptographic AP2 biometric mandate step-up challenge for high-risk payments."""
    return request_ap2_step_up_impl(
        account_id=account_id,
        transaction_id=transaction_id,
        amount=amount,
    )


if __name__ == "__main__":
    mcp.run(transport="stdio")

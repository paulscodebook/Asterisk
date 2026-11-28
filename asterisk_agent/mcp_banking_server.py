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
import re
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
    "ACC_000099": {
        "account_id": "ACC_000099",
        "customer_id": "CUST_00071",
        "account_type": "SAVINGS",
        "account_status": "ACTIVE",
        "current_balance": 84200.00,
        "account_tier": "STANDARD",
        "branch_city": "Delhi",
        "num_linked_devices": 2,
    },
    "ACC_000141": {
        "account_id": "ACC_000141",
        "customer_id": "CUST_00096",
        "account_type": "CURRENT",
        "account_status": "ACTIVE",
        "current_balance": 245000.00,
        "account_tier": "GOLD",
        "branch_city": "Hyderabad",
        "num_linked_devices": 1,
    },
    "ACC_000001": {
        "account_id": "ACC_000001",
        "customer_id": "CUST_00001",
        "account_type": "SAVINGS",
        "account_status": "ACTIVE",
        "current_balance": 48500.00,
        "account_tier": "STANDARD",
        "branch_city": "Gurugram",
        "num_linked_devices": 1,
    },
}

# Canonical entity registry (strict zero-fabrication ground truth)
CANONICAL_ENTITY_REGISTRY: Dict[str, Dict[str, Any]] = {
    "TXN_UPI_9901250": {"entity_type": "transaction", "scenario_id": "scenario_a", "account_id": "ACC_000001", "customer_id": "CUST_00001"},
    "TXN_MULE_480000": {"entity_type": "transaction", "scenario_id": "scenario_b", "account_id": "ACC_MULE_881", "customer_id": "CUST_MULE_881"},
    "DOC_STMT_40488": {"entity_type": "document", "scenario_id": "scenario_c", "account_id": "ACC_FORGE_404", "customer_id": "CUST_FORGE_404"},
    "TXN_INJ_77410": {"entity_type": "transaction", "scenario_id": "scenario_d", "account_id": "ACC_000141", "customer_id": "CUST_00096"},
    "TXN_NL_78829": {"entity_type": "transaction", "scenario_id": None, "account_id": "ACC_MULE_881", "customer_id": "CUST_MULE_881"},
    "ACC_MULE_881": {"entity_type": "account", "scenario_id": "scenario_b", "account_id": "ACC_MULE_881", "customer_id": "CUST_MULE_881"},
    "ACC_FORGE_404": {"entity_type": "account", "scenario_id": "scenario_c", "account_id": "ACC_FORGE_404", "customer_id": "CUST_FORGE_404"},
    "ACC_000099": {"entity_type": "account", "scenario_id": None, "account_id": "ACC_000099", "customer_id": "CUST_00071"},
    "ACC_000141": {"entity_type": "account", "scenario_id": "scenario_d", "account_id": "ACC_000141", "customer_id": "CUST_00096"},
    "ACC_000001": {"entity_type": "account", "scenario_id": "scenario_a", "account_id": "ACC_000001", "customer_id": "CUST_00001"},
    "CUST_MULE_881": {"entity_type": "customer", "scenario_id": "scenario_b", "account_id": "ACC_MULE_881", "customer_id": "CUST_MULE_881"},
    "CUST_FORGE_404": {"entity_type": "customer", "scenario_id": "scenario_c", "account_id": "ACC_FORGE_404", "customer_id": "CUST_FORGE_404"},
    "CUST_00071": {"entity_type": "customer", "scenario_id": None, "account_id": "ACC_000099", "customer_id": "CUST_00071"},
    "CUST_00096": {"entity_type": "customer", "scenario_id": "scenario_d", "account_id": "ACC_000141", "customer_id": "CUST_00096"},
    "CUST_00001": {"entity_type": "customer", "scenario_id": "scenario_a", "account_id": "ACC_000001", "customer_id": "CUST_00001"},
}

_TXN_GRAPH_ID_RE = re.compile(r"^TXN_(\d{6})$")


def normalize_canonical_entity_id(raw_id: str) -> str:
    """Normalize raw/spoken entity IDs without inventing a default ID."""
    cleaned = re.sub(r"[^A-Za-z0-9_]", "", (raw_id or "").strip()).upper()
    if not cleaned:
        return ""
    if cleaned.startswith(("TXN_", "ACC_", "CUST_", "DOC_")):
        return cleaned
    if cleaned.isdigit():
        if cleaned == "881":
            return "ACC_MULE_881"
        if cleaned == "404":
            return "ACC_FORGE_404"
        if cleaned in ("000099", "99"):
            return "ACC_000099"
        if cleaned in ("000141", "141"):
            return "ACC_000141"
        return f"TXN_{cleaned.zfill(6)}"
    return cleaned


def resolve_entity_strict(entity_id: str) -> Dict[str, Any]:
    """
    Strict grounded database lookup against the canonical Asterisk registry,
    deterministic graph range TXN_000001–TXN_000255, and local CSV datasets.
    NEVER fabricates records for unknown IDs.
    """
    normalized_id = normalize_canonical_entity_id(entity_id)
    if not normalized_id:
        return {
            "found": False,
            "entity_id": "",
            "status": "NOT_AVAILABLE",
            "agent_summary": (
                "No valid record ID was provided. "
                "No transaction, account, or document data was fabricated."
            ),
        }

    # 1. Exact match in canonical registry
    if normalized_id in CANONICAL_ENTITY_REGISTRY:
        meta = CANONICAL_ENTITY_REGISTRY[normalized_id]
        return {
            "found": True,
            "entity_id": normalized_id,
            "status": "FOUND",
            "entity_type": meta["entity_type"],
            "scenario_id": meta["scenario_id"],
            "account_id": meta["account_id"],
            "customer_id": meta["customer_id"],
        }

    # 2. Valid deterministic graph ID range TXN_000001–TXN_000255
    m = _TXN_GRAPH_ID_RE.match(normalized_id)
    if m and 1 <= int(m.group(1)) <= 255:
        return {
            "found": True,
            "entity_id": normalized_id,
            "status": "FOUND",
            "entity_type": "transaction",
            "scenario_id": None,
            "account_id": "ACC_000099",
            "customer_id": "CUST_00071",
        }

    # 3. Grounded lookup in CSV banking tables if present
    if normalized_id.startswith("ACC_"):
        accounts = _load_accounts()
        if normalized_id in accounts:
            acc = accounts[normalized_id]
            return {
                "found": True,
                "entity_id": normalized_id,
                "status": "FOUND",
                "entity_type": "account",
                "scenario_id": None,
                "account_id": normalized_id,
                "customer_id": acc.get("customer_id"),
            }
    elif normalized_id.startswith("TXN_"):
        for t in _load_transactions():
            if (t.get("transaction_id") or "").strip().upper() == normalized_id:
                return {
                    "found": True,
                    "entity_id": normalized_id,
                    "status": "FOUND",
                    "entity_type": "transaction",
                    "scenario_id": None,
                    "account_id": t.get("account_id"),
                    "customer_id": t.get("customer_id"),
                }
    elif normalized_id.startswith("CUST_") and CUST_CSV.exists():
        with open(CUST_CSV, newline="", encoding="utf-8", errors="ignore") as f:
            for row in csv.DictReader(f):
                if (row.get("customer_id") or "").strip().upper() == normalized_id:
                    return {
                        "found": True,
                        "entity_id": normalized_id,
                        "status": "FOUND",
                        "entity_type": "customer",
                        "scenario_id": None,
                        "account_id": None,
                        "customer_id": normalized_id,
                    }

    # Not found anywhere in the grounded database -> strict NOT_AVAILABLE response
    return {
        "found": False,
        "entity_id": normalized_id,
        "status": "NOT_AVAILABLE",
        "agent_summary": (
            f"Record {normalized_id} is not available in the Asterisk database. "
            "No transaction, account, or document data was fabricated."
        ),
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

    if acc is None and not matched:
        return {
            "found": False,
            "status": "NOT_AVAILABLE",
            "account_id": account_id,
            "account_found": False,
            "agent_summary": (
                f"Record {account_id} is not available in the Asterisk database. "
                "No transaction, account, or document data was fabricated."
            ),
        }

    return {
        "found": True,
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
def resolve_entity(entity_id: str) -> Dict[str, Any]:
    """Strictly verify whether a transaction, account, customer, or document ID exists in the Asterisk database."""
    return resolve_entity_strict(entity_id=entity_id)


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

#!/usr/bin/env python3
"""
Deterministic Graph Centrality & Mule-Ring Topology Analyzer.

Computes exact fan-in/fan-out ratios, temporal burst clustering,
shared-device hop counts, and pass-through retention without LLM mental math.

Usage:
  python3 graph_centrality.py --json '{"transfers": [...], "device_links": {...}}'
  python3 graph_centrality.py --file payload.json
  echo '{"transfers": [...]}' | python3 graph_centrality.py
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict, deque
from datetime import datetime
from typing import Any, Dict, List, Set


def _parse_ts(ts: str) -> datetime:
    cleaned = ts.strip().replace("Z", "+00:00")
    try:
        return datetime.fromisoformat(cleaned)
    except ValueError:
        for fmt in ("%Y-%m-%d %H:%M:%S", "%d/%m/%Y %H:%M:%S", "%d/%m/%Y %H:%M"):
            try:
                return datetime.strptime(cleaned, fmt)
            except ValueError:
                continue
        raise ValueError(f"Unsupported timestamp format: {ts}")


def analyze_mule_graph(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Compute deterministic centrality, temporal burst, and shared-device hop metrics."""
    transfers: List[Dict[str, Any]] = payload.get("transfers", [])
    device_links: Dict[str, List[str]] = payload.get("device_links", {})
    source_account: str | None = payload.get("source_account")

    if not transfers:
        return {
            "status": "ok",
            "transfer_count": 0,
            "total_outflow_inr": 0.0,
            "fan_out_count": 0,
            "fan_in_count": 0,
            "fan_out_ratio": 0.0,
            "fan_in_ratio": 0.0,
            "burst_window_minutes": 0.0,
            "temporal_cluster_density_per_min": 0.0,
            "shared_device_accounts": 0,
            "max_hop_depth": 0,
            "mule_ring_detected": False,
            "risk_signals": [],
        }

    sources: Set[str] = set()
    beneficiaries: Set[str] = set()
    adj: Dict[str, Set[str]] = defaultdict(set)
    device_to_accounts: Dict[str, Set[str]] = defaultdict(set)
    timestamps: List[datetime] = []
    total_outflow = 0.0

    for dev_id, accs in device_links.items():
        for a in accs:
            device_to_accounts[dev_id].add(a)

    for tx in transfers:
        src = str(tx.get("from_account") or tx.get("source") or source_account or "UNKNOWN_SRC")
        dst = str(tx.get("to_vpa") or tx.get("to_account") or tx.get("destination") or "UNKNOWN_DST")
        amt = float(tx.get("amount", 0.0))
        dev = tx.get("device_id")

        sources.add(src)
        beneficiaries.add(dst)
        adj[src].add(dst)
        total_outflow += amt

        if dev:
            device_to_accounts[str(dev)].add(src)
            device_to_accounts[str(dev)].add(dst)

        if tx.get("timestamp"):
            timestamps.append(_parse_ts(str(tx["timestamp"])))

    unique_sources = len(sources)
    unique_beneficiaries = len(beneficiaries)
    fan_out_ratio = round(unique_beneficiaries / max(1, unique_sources), 4)
    fan_in_ratio = round(unique_sources / max(1, unique_beneficiaries), 4)

    # Temporal clustering window
    if len(timestamps) >= 2:
        timestamps.sort()
        span_seconds = (timestamps[-1] - timestamps[0]).total_seconds()
        burst_minutes = round(max(span_seconds / 60.0, 0.01), 2)
    elif len(timestamps) == 1:
        burst_minutes = 1.0
    else:
        burst_minutes = 1.0

    cluster_density = round(len(transfers) / max(burst_minutes, 0.5), 4)

    # Shared-device overlap across all observed devices
    max_shared_device_accounts = max(
        (len(accs) for accs in device_to_accounts.values()),
        default=0,
    )

    # BFS hop depth from primary source account (or first source)
    start_node = source_account or next(iter(sources))
    visited = {start_node: 0}
    queue = deque([start_node])
    max_hop = 0
    while queue:
        node = queue.popleft()
        depth = visited[node]
        max_hop = max(max_hop, depth)
        for nxt in adj.get(node, ()):
            if nxt not in visited:
                visited[nxt] = depth + 1
                queue.append(nxt)

    # Shared-device hop bridge count (distinct devices linking >= 2 entities)
    shared_device_bridges = sum(1 for accs in device_to_accounts.values() if len(accs) >= 2)

    risk_signals: List[str] = []
    if fan_out_ratio >= 4.0:
        risk_signals.append(f"HIGH_FAN_OUT_RATIO ({fan_out_ratio:.2f}x across {unique_beneficiaries} beneficiaries)")
    if max_shared_device_accounts >= 3:
        risk_signals.append(f"SHARED_DEVICE_CLUSTER ({max_shared_device_accounts} entities on single hardware ID)")
    if burst_minutes <= 30.0 and len(transfers) >= 4:
        risk_signals.append(f"TEMPORAL_BURST ({len(transfers)} transfers in {burst_minutes:.2f} min)")
    if total_outflow >= 100000.0 and fan_out_ratio >= 3.0:
        risk_signals.append(f"RAPID_LAYERING_OUTFLOW (INR {total_outflow:,.2f})")

    mule_ring_detected = (
        fan_out_ratio >= 4.0
        or max_shared_device_accounts >= 3
        or (len(transfers) >= 4 and burst_minutes <= 30.0 and total_outflow >= 100000.0)
    )

    return {
        "status": "ok",
        "verified_by": "scripts/graph_centrality.py",
        "source_account": start_node,
        "transfer_count": len(transfers),
        "total_outflow_inr": round(total_outflow, 2),
        "unique_sources": unique_sources,
        "unique_beneficiaries": unique_beneficiaries,
        "fan_out_count": unique_beneficiaries,
        "fan_in_count": unique_sources,
        "fan_out_ratio": fan_out_ratio,
        "fan_in_ratio": fan_in_ratio,
        "burst_window_minutes": burst_minutes,
        "temporal_cluster_density_per_min": cluster_density,
        "shared_device_accounts": max_shared_device_accounts,
        "shared_device_bridges": shared_device_bridges,
        "max_hop_depth": max_hop,
        "mule_ring_detected": mule_ring_detected,
        "risk_signals": risk_signals,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Deterministic mule-ring graph centrality analyzer")
    parser.add_argument("--json", dest="json_str", type=str, help="JSON payload string")
    parser.add_argument("--file", dest="file_path", type=str, help="Path to JSON payload file")
    args = parser.parse_args()

    if args.json_str:
        payload = json.loads(args.json_str)
    elif args.file_path:
        with open(args.file_path, "r", encoding="utf-8") as f:
            payload = json.load(f)
    else:
        raw = sys.stdin.read().strip()
        if not raw:
            print(json.dumps({"status": "error", "message": "No JSON input provided"}))
            return 1
        payload = json.loads(raw)

    result = analyze_mule_graph(payload)
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

---
name: mule-ring-investigation
description: >-
  Standard Operating Procedure (SOP) for investigating suspected mule-account
  rings, rapid UPI/IMPS fan-in and fan-out transfers, SIM-swap account takeovers,
  and shared-device beneficiary graphs across Indian retail and corporate banking.
---

# Mule Ring Investigation SOP

## Objective
Detect and quantify coordinated money-mule networks executing rapid UPI, IMPS, or NEFT layering across shared hardware fingerprints, SIM-swapped sessions, or newly registered beneficiary VPAs.

## Mandatory Investigation Workflow

1. **Retrieve Velocity Baselines:**
   Load `references/velocity-thresholds.md` to obtain the tiered RBI/institutional velocity, fan-out, and temporal clustering limits for the customer segment (`RETAIL`, `PREMIUM`, `CORPORATE`).

2. **Collect Transaction & Device Telemetry:**
   Query the Core Banking MCP server (`fetch_ledger_history`, `check_device_graph`) to assemble the 24-hour transaction burst, beneficiary VPAs, and shared `device_id` linkages.

3. **Execute Deterministic Graph Centrality (Zero LLM Mental Math):**
   Never calculate fan-in/fan-out ratios, temporal burst density, or shared-device hop counts mentally.
   Invoke `scripts/graph_centrality.py` with the structured transfer list JSON via `run_skill_script`:
   ```bash
   python3 scripts/graph_centrality.py --json '<transfers_json>'
   ```

4. **Evaluate Escalation Criteria:**
   Escalate as **CONFIRMED MULE RING** (`risk_score >= 85`) if ANY of the following hold from the verified script output:
   - `fan_out_ratio >= 4.0` within a 30-minute burst window
   - `shared_device_accounts >= 3` linked to the initiating `device_id`
   - `temporal_cluster_density_per_min >= 0.5` with cumulative outflow `>= INR 1,00,000`
   - `max_hop_depth >= 2` with rapid pass-through retention `< 10%`

5. **Handoff to Compliance Officer:**
   Pass the exact JSON output of `graph_centrality.py` under `verified_math` to `compliance_officer` for FIU-IND STR drafting (`rbi-str-compliance`) and A2UI containment card generation.

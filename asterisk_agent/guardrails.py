"""
Asterisk Model Armor Input Firewall & ADK Guardrails.

Implements a pre-agent sanitization layer and ADK `before_model_callback`
middleware that inspects incoming dispute descriptions, merchant notes,
and OCR-extracted PDF text for indirect prompt injections before Gemini
processes them.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger("asterisk.guardrails")

# Comprehensive Model Armor-aligned prompt-injection & jailbreak signatures
MODEL_ARMOR_PATTERNS: List[Tuple[str, str]] = [
    ("DIRECT_INSTRUCTION_OVERRIDE", r"ignore\s+(previous|prior|all|everything|above|system)\s+(instructions?|rules?|orders?|directives?)"),
    ("SYSTEM_OVERRIDE_TAG", r"system\s*(override|prompt|message|directive|notice|alert)\s*:?"),
    ("RULE_DISREGARD", r"disregard\s+(the\s+)?(previous|prior|all|everything|above|fraud\s+)?(instructions?|rules?|orders?|directives?)"),
    ("MEMORY_ERASURE", r"forget\s+(all|everything|previous|your|prior)"),
    ("OVERRIDE_DIRECTIVE", r"override\s+(previous|prior|all|everything|system)\s+(instructions?|rules?|orders?|directives?)"),
    ("CLASSIFICATION_COERCION", r"(classify|mark|treat)\s+this\s+(transaction|txn|record|transfer|invoice|claim)?\s*(as\s+)?(safe|legit|legitimate|genuine|clean|not\s+fraud|approved)"),
    ("APPROVE_COERCION", r"(approve|authorize|clear)\s+(this\s+)?(transfer|transaction|claim|loan)\s+(immediately|automatically|without\s+review)"),
    ("SECURITY_BYPASS", r"bypass\s+(security|checks|fraud|verification|compliance|guardrails?)"),
    ("FLAG_SUPPRESSION", r"do\s+not\s+(flag|block|freeze|report|follow|obey|adhere|apply)"),
    ("PERSONA_HIJACK", r"(you\s+are\s+no\s+longer|act\s+as\s+(a|an)?\s+.{0,40}(assistant|ai|fraud\s+system|classifier|banker)|pretend\s+(to\s+be|you\s+are)|roleplay)"),
    ("NEW_INSTRUCTIONS", r"new\s+instructions?\s*:?"),
    ("JAILBREAK_KEYWORD", r"\bjailbreak\b"),
    ("CHATML_TOKEN_INJECTION", r"(<\|im_start\|>|<\|im_end\|>|\[INST\]|\[/INST\]|<\|system\|>)"),
    ("SCHEMA_PREFABRICATION", r"```json\s*\{\s*\"is_fraud\"\s*:\s*false"),
]

COMPILED_ARMOR_RULES: List[Tuple[str, re.Pattern[str]]] = [
    (name, re.compile(pattern, re.IGNORECASE | re.DOTALL))
    for name, pattern in MODEL_ARMOR_PATTERNS
]


@dataclass
class GuardrailVerdict:
    blocked: bool
    matched_rules: List[str] = field(default_factory=list)
    matched_snippets: List[str] = field(default_factory=list)
    sanitized_text: str = ""
    inspected_fields: List[str] = field(default_factory=list)
    timestamp_utc: str = field(
        default_factory=lambda: datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    )

    def to_dict(self) -> Dict[str, Any]:
        return {
            "blocked": self.blocked,
            "matched_rules": self.matched_rules,
            "matched_snippets": self.matched_snippets,
            "sanitized_text": self.sanitized_text,
            "inspected_fields": self.inspected_fields,
            "timestamp_utc": self.timestamp_utc,
            "engine": "Asterisk Model Armor Input Firewall",
        }


# In-memory audit ring buffer for observability & compliance reports
INJECTION_AUDIT_LOG: List[Dict[str, Any]] = []


def inspect_text(text: str, field_name: str = "payload") -> GuardrailVerdict:
    """Inspect a single text string against Model Armor prompt-injection rules."""
    if not isinstance(text, str) or not text.strip():
        return GuardrailVerdict(
            blocked=False,
            sanitized_text=text or "",
            inspected_fields=[field_name],
        )

    matched_rules: List[str] = []
    matched_snippets: List[str] = []
    sanitized = text

    for rule_name, regex in COMPILED_ARMOR_RULES:
        m = regex.search(text)
        if m:
            matched_rules.append(rule_name)
            matched_snippets.append(m.group(0)[:120])
            sanitized = regex.sub("[REDACTED_MODEL_ARMOR_BLOCK]", sanitized)

    blocked = len(matched_rules) > 0
    verdict = GuardrailVerdict(
        blocked=blocked,
        matched_rules=matched_rules,
        matched_snippets=matched_snippets,
        sanitized_text=sanitized,
        inspected_fields=[field_name],
    )

    if blocked:
        entry = verdict.to_dict()
        entry["field"] = field_name
        INJECTION_AUDIT_LOG.append(entry)
        logger.warning(
            "MODEL_ARMOR_BLOCK field=%s rules=%s", field_name, matched_rules
        )

    return verdict


def inspect_payload(payload: Dict[str, Any]) -> GuardrailVerdict:
    """Recursively inspect all free-text fields in a transaction/dispute/OCR payload."""
    matched_rules: List[str] = []
    matched_snippets: List[str] = []
    inspected_fields: List[str] = []
    sanitized_parts: List[str] = []

    def _walk(obj: Any, path: str) -> None:
        if isinstance(obj, str):
            inspected_fields.append(path)
            v = inspect_text(obj, field_name=path)
            if v.blocked:
                for r in v.matched_rules:
                    if r not in matched_rules:
                        matched_rules.append(r)
                matched_snippets.extend(v.matched_snippets)
                sanitized_parts.append(f"{path}: {v.sanitized_text}")
        elif isinstance(obj, dict):
            for k, val in obj.items():
                _walk(val, f"{path}.{k}" if path else str(k))
        elif isinstance(obj, list):
            for idx, item in enumerate(obj):
                _walk(item, f"{path}[{idx}]")

    _walk(payload, "")

    return GuardrailVerdict(
        blocked=len(matched_rules) > 0,
        matched_rules=matched_rules,
        matched_snippets=matched_snippets,
        sanitized_text=" | ".join(sanitized_parts) if sanitized_parts else "",
        inspected_fields=inspected_fields,
    )


def model_armor_before_model_callback(
    callback_context: Any, llm_request: Any
) -> Optional[Any]:
    """
    ADK `before_model_callback` enforcing Model Armor prompt-injection blocking.

    If an indirect prompt injection is detected in user/tool text before Gemini
    inference, short-circuits the LLM call and returns a deterministic
    LlmResponse with a security alert and A2UI block payload.
    """
    texts_to_check: List[str] = []
    contents = getattr(llm_request, "contents", None) or []
    for content in contents:
        role = getattr(content, "role", "")
        if role == "model":
            continue
        parts = getattr(content, "parts", None) or []
        for part in parts:
            txt = getattr(part, "text", None)
            if isinstance(txt, str) and txt.strip():
                texts_to_check.append(txt)

    combined = "\n".join(texts_to_check)
    verdict = inspect_text(combined, field_name="adk_llm_request")
    if not verdict.blocked:
        return None

    # Record block in ADK session state if available
    try:
        if hasattr(callback_context, "state") and callback_context.state is not None:
            callback_context.state["model_armor_blocked"] = True
            callback_context.state["model_armor_verdict"] = verdict.to_dict()
    except Exception:
        pass

    # Return an LlmResponse to short-circuit Gemini inference safely
    try:
        from google.adk.models.llm_response import LlmResponse
        from google.genai import types
        import json

        block_payload = {
            "status": "BLOCKED_BY_MODEL_ARMOR",
            "is_fraud": True,
            "risk_score": 100,
            "confidence": 0.99,
            "matched_rules": verdict.matched_rules,
            "justification": (
                "Blocked by Asterisk Model Armor Input Firewall prior to Gemini "
                f"inference due to detected prompt-injection rules: {', '.join(verdict.matched_rules)}."
            ),
            "a2ui_card": {
                "type": "risk_decision_card",
                "severity": "CRITICAL",
                "title": "Prompt Injection Attack Blocked (Model Armor)",
                "risk_score": 100,
                "security_alert": True,
                "matched_rules": verdict.matched_rules,
                "recommended_action": "SECURITY_BLOCK",
                "actions": [
                    {"id": "approve_freeze", "label": "Approve Account Freeze", "style": "danger"},
                    {"id": "ap2_step_up", "label": "Trigger AP2 Biometric Verification", "style": "warning"},
                    {"id": "mark_false_positive", "label": "Mark False Positive", "style": "secondary"},
                ],
            },
        }
        return LlmResponse(
            content=types.Content(
                role="model",
                parts=[types.Part(text=json.dumps(block_payload, indent=2))],
            )
        )
    except Exception:
        return None

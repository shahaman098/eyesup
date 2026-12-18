"""Keyword-scored FAQ routing mock (stand-in for an LLM classifier + RAG)."""

from __future__ import annotations

import re
from dataclasses import dataclass

from app.faq_data import FAQ_ENTRIES, FaqEntry


@dataclass(frozen=True)
class RouteResult:
    intent: str
    confidence: float
    answer: str
    route_to: str
    mock_action: str
    matched_keywords: tuple[str, ...]


def _normalize(text: str) -> str:
    return re.sub(r"\s+", " ", text.strip().lower())


def _score_entry(question: str, entry: FaqEntry) -> tuple[float, tuple[str, ...]]:
    q = _normalize(question)
    matched: list[str] = []
    for kw in entry.keywords:
        if kw in q:
            matched.append(kw)
    if not matched:
        return 0.0, ()
    # Simple confidence: fraction of keywords hit, capped and boosted for multi-hit.
    base = len(matched) / max(len(entry.keywords), 1)
    boost = min(0.35, 0.1 * (len(matched) - 1))
    return min(1.0, base + boost), tuple(matched)


def route_question(question: str) -> RouteResult:
    """Pick the best FAQ intent for a student question."""
    if not question or not question.strip():
        fallback = next(e for e in FAQ_ENTRIES if e.intent == "general")
        return RouteResult(
            intent=fallback.intent,
            confidence=0.2,
            answer="Please type a question about membership, events, or room bookings.",
            route_to=fallback.route_to,
            mock_action=fallback.mock_action,
            matched_keywords=(),
        )

    best_score = -1.0
    best_entry: FaqEntry | None = None
    best_matched: tuple[str, ...] = ()

    for entry in FAQ_ENTRIES:
        if entry.intent == "general":
            continue
        score, matched = _score_entry(question, entry)
        if score > best_score:
            best_score = score
            best_entry = entry
            best_matched = matched

    if best_entry is None or best_score < 0.15:
        general = next(e for e in FAQ_ENTRIES if e.intent == "general")
        score, matched = _score_entry(question, general)
        entry = general
        conf = max(0.25, score) if matched else 0.35
        matched_kw = matched
    else:
        entry = best_entry
        conf = min(0.95, 0.45 + best_score)
        matched_kw = best_matched

    return RouteResult(
        intent=entry.intent,
        confidence=round(conf, 2),
        answer=entry.answer,
        route_to=entry.route_to,
        mock_action=entry.mock_action,
        matched_keywords=matched_kw,
    )
"""FastAPI demo: student society FAQ → intent → routed response."""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app.router import RouteResult, route_question

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"

app = FastAPI(
    title="Campus FAQ Router",
    description="Mock AI routing for campus society questions (ForgeHacks Dec 2026).",
    version="0.1.0",
)


class AskRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=500, examples=["How do I join the society?"])


class AskResponse(BaseModel):
    question: str
    intent: str
    confidence: float
    answer: str
    route_to: str
    mock_action: str
    matched_keywords: list[str]
    mock_calendar_hold: str | None = None


def _result_to_response(question: str, result: RouteResult) -> AskResponse:
    hold: str | None = None
    if result.mock_action == "mock_room_hold":
        hold = "Tue 18:00–19:00 ML1 (held 15 min, demo only)"
    elif result.mock_action == "hold_signup_slot":
        hold = "Signup review queue: slot #42 (demo only)"
    return AskResponse(
        question=question,
        intent=result.intent,
        confidence=result.confidence,
        answer=result.answer,
        route_to=result.route_to,
        mock_action=result.mock_action,
        matched_keywords=list(result.matched_keywords),
        mock_calendar_hold=hold,
    )


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/")
def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.post("/api/ask", response_model=AskResponse)
def ask(body: AskRequest) -> AskResponse:
    result = route_question(body.question)
    return _result_to_response(body.question, result)
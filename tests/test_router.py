"""Tests for FAQ routing mock."""

from fastapi.testclient import TestClient

from app.main import app
from app.router import route_question

client = TestClient(app)


def test_membership_intent() -> None:
    r = route_question("How do I join the society and pay the fee?")
    assert r.intent == "membership"
    assert r.confidence >= 0.4
    assert "membership" in r.matched_keywords or "join" in r.matched_keywords


def test_events_intent() -> None:
    r = route_question("When is the next workshop event?")
    assert r.intent == "events"


def test_welfare_escalation() -> None:
    r = route_question("I need welfare support, something unsafe happened")
    assert r.intent == "welfare"
    assert r.mock_action == "escalate_priority"


def test_api_ask() -> None:
    res = client.post("/api/ask", json={"question": "Can I book a room for our meetup?"})
    assert res.status_code == 200
    data = res.json()
    assert data["intent"] == "room_booking"
    assert data["mock_calendar_hold"] is not None


def test_health() -> None:
    assert client.get("/health").json() == {"status": "ok"}


def test_index_accessibility_markers() -> None:
    res = client.get("/")
    assert res.status_code == 200
    html = res.text
    assert 'aria-live="polite"' in html
    assert "<main>" in html
    assert 'for="q"' in html
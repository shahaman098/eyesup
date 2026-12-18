"""Campus society FAQ corpus and routing metadata (mock knowledge base)."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class FaqEntry:
    intent: str
    keywords: tuple[str, ...]
    answer: str
    route_to: str
    mock_action: str


FAQ_ENTRIES: tuple[FaqEntry, ...] = (
    FaqEntry(
        intent="membership",
        keywords=("join", "member", "signup", "sign up", "fee", "membership"),
        answer=(
            "Membership is open all year. Fill the Brunel+ form and pay the £5 society fee. "
            "We confirm within 48 hours."
        ),
        route_to="membership_bot",
        mock_action="hold_signup_slot",
    ),
    FaqEntry(
        intent="events",
        keywords=("event", "workshop", "talk", "when", "next", "calendar", "meetup"),
        answer=(
            "We run weekly study sessions on Wednesdays 6pm in ML1 and monthly industry talks. "
            "Check the society Instagram for the latest room."
        ),
        route_to="events_team",
        mock_action="send_event_digest",
    ),
    FaqEntry(
        intent="room_booking",
        keywords=("book", "room", "venue", "hall", "location", "where"),
        answer=(
            "Room bookings go through the SU portal. For urgent changes, email the committee "
            "with your event title and headcount."
        ),
        route_to="committee_inbox",
        mock_action="mock_room_hold",
    ),
    FaqEntry(
        intent="welfare",
        keywords=("complaint", "harassment", "unsafe", "help", "welfare", "support"),
        answer=(
            "Your message is treated confidentially. A welfare officer will contact you within "
            "one working day. In an emergency call campus security."
        ),
        route_to="welfare_officer",
        mock_action="escalate_priority",
    ),
    FaqEntry(
        intent="general",
        keywords=("hello", "hi", "what", "who", "about", "society"),
        answer=(
            "We are the Brunel AI Society: projects, hackathons, and peer mentoring. "
            "Ask about membership, events, or rooms."
        ),
        route_to="general_inbox",
        mock_action="log_interaction",
    ),
)
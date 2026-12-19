# AccessED Hacks 2026 entry: EyesUp

**The entry is [`eyesup/`](eyesup/).** EyesUp is a static web page that pauses a captioned lesson just before the picture changes, so deaf students can finish reading before the action plays.

- Live demo: https://eyesup.vercel.app
- Read [`eyesup/README.md`](eyesup/README.md) for the problem, how to run it, tests, credits and limits.
- Run it: `cd eyesup && python3 -m http.server 8000`, then open http://localhost:8000/
- Tests: `cd eyesup && node --test`

## Earlier scaffold (not part of the entry)

The rest of this repository (`app/`, `static/`, `tests/`) is an earlier Campus FAQ Router scaffold. It is kept for history and is not judged as part of EyesUp. Its notes follow.


**AccessED Hacks 2026** — accessibility-first campus support routing (online, Devpost).

### Problem

University societies answer the same questions hundreds of times each term: membership fees,
event times, room bookings, and welfare escalations. Committee inboxes overflow on WhatsApp and
Instagram DMs, so prospective members wait days for a reply and drop off before their first event.

### Solution

**Campus FAQ Router** is a small API that turns noisy student messages into structured intents,
instant FAQ answers, and the right internal queue (membership bot, events team, welfare officer).
This repo uses a transparent keyword router as a stand-in for an LLM classifier plus retrieval;
the shape of the API is what you would wire to Twilio voice, a web chat widget, or Brunel+ forms.

### Demo

```bash
cd accessed-hacks-2026
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8765
```

Open [http://127.0.0.1:8765](http://127.0.0.1:8765) and ask a question, or call the API:

```bash
curl -s -X POST http://127.0.0.1:8765/api/ask \
  -H 'Content-Type: application/json' \
  -d '{"question":"How do I join the society?"}' | python3 -m json.tool
```

### Tests

```bash
source .venv/bin/activate
pytest -q
```

### Architecture

| Layer | Role |
|-------|------|
| `static/index.html` | Minimal browser UI for judges |
| `app/router.py` | Intent scoring mock (replace with embeddings + LLM) |
| `app/faq_data.py` | Society FAQ corpus and routing targets |
| `app/main.py` | FastAPI `/api/ask` and `/health` |

### License

MIT — see [LICENSE](LICENSE).

### Author

Aman Kumar Sah (`shahaman098`) — Brunel University London, Hack4Service AcessHack.
"""Find hand therapists near a city using Nimble's WebRouter (github.com/Nimbleway/webrouter).

Listens on localhost:8788 (stdlib http.server, no web framework).

    GET /clinics?city=Waterloo,%20Ontario[&force_fail=nimble]
    GET /exercise-images?q=hook%20fist[&force_fail=nimble]
    GET /health

Search runs through an explicit fallback chain, tried in order, and the response reports it:
    1. nimble   (NIMBLE_API_KEY if set, otherwise WebRouter's keyless Nimble tier)
    2. tavily   (only if TAVILY_API_KEY is set)
    3. exa-mcp, you-mcp, parallel-mcp   (keyless)

Any failure or a total time over 8 s returns the saved results in cache/ with "cached": true.

Save a fresh cache file from a real search:   python service.py --save "Waterloo, Ontario"
"""

from __future__ import annotations

import json
import os
import re
import sys
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urljoin, urlparse

HERE = Path(__file__).resolve().parent
CACHE_DIR = HERE / "cache"
PORT = int(os.environ.get("WEBROUTER_PORT", "8788"))
TOTAL_TIMEOUT_S = 8.0
MAX_RESULTS = 5
DEFAULT_CITY = "Waterloo, Ontario"

QUERIES = [
    "hand therapist carpal tunnel {city}",
    "physiotherapy clinic hand wrist {city}",
]


def load_env_file() -> None:
    """Read NIMBLE_API_KEY etc. from app/.env without needing python-dotenv."""
    env = HERE.parent.parent / ".env"
    if not env.is_file():
        return
    for line in env.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key, value = key.strip(), value.strip().strip('"').strip("'")
        if key and value and key not in os.environ:
            os.environ[key] = value


load_env_file()

try:
    from web_router import WebRouter  # pip package: webrouter
except Exception as exc:  # pragma: no cover - reported at startup
    print(f"WebRouter is not installed ({exc}). Run: pip install -r requirements.txt", flush=True)
    WebRouter = None  # type: ignore[assignment]


def slug(city: str) -> str:
    first = city.split(",")[0].strip().lower()
    return re.sub(r"[^a-z0-9]+", "-", first).strip("-") or "waterloo"


def read_cache(city: str) -> dict | None:
    """Saved results for this city, else the Waterloo demo file (reported as such)."""
    for name, same_city in ((slug(city), True), ("waterloo", False)):
        path = CACHE_DIR / f"{name}.json"
        if path.is_file():
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
            except Exception:
                continue
            data["cached"] = True
            data["requested_city"] = city
            if not same_city:
                data["note"] = f"No saved results for {city}; showing saved results for {data.get('city', 'Waterloo, Ontario')}."
            return data
    return None


def clean(text: str | None, limit: int = 220) -> str:
    text = re.sub(r"(?i)top of page", " ", text or "")
    text = re.sub(r"[#*_>`]+", " ", text)  # markdown noise from page extracts
    text = re.sub(r"\s+", " ", text).strip()
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def provider_chain() -> list[str]:
    chain = ["nimble"]
    if os.environ.get("TAVILY_API_KEY"):
        chain.append("tavily")
    chain += ["exa-mcp", "you-mcp", "parallel-mcp"]
    return chain


def search_with(router, provider: str, city: str, deadline: float, queries: list[str] | None = None, limit: int = MAX_RESULTS):
    """Run both queries with one provider. Returns (provider_that_answered, merged results)."""
    merged: list[dict] = []
    seen: set[str] = set()
    answered = provider
    templates = queries or QUERIES
    for i, template in enumerate(templates):
        remaining = deadline - time.monotonic()
        if remaining <= 0.5:
            break
        # Split the remaining time between the queries still to run.
        timeout = max(1.0, min(5.0, remaining / (len(templates) - i)))
        kwargs: dict = {"max_results": 5, "timeout": timeout}
        if provider == "nimble" and not os.environ.get("NIMBLE_API_KEY"):
            pass  # no key: let WebRouter's own routing use Nimble's keyless tier
        else:
            kwargs["provider"] = provider
        try:
            response = router.search(template.format(city=city), **kwargs)
        except Exception:
            if i == 0:
                raise
            break
        answered = str(getattr(response, "provider", provider))
        for item in response.results:
            url = (item.url or "").strip()
            key = re.sub(r"^https?://(www\.)?", "", url).rstrip("/").lower()
            if not url or key in seen:
                continue
            seen.add(key)
            text = f"{item.description or ''} {item.content or ''}"
            md_images = re.findall(r"!\[[^\]]*\]\((https?://[^)\s]+\.(?:jpe?g|png|webp))", text, re.I)
            merged.append({"title": clean(item.title, 120) or url, "url": url, "snippet": clean(item.description or item.content), "images": md_images[:3]})
    return answered, merged[:limit]


def run_search(city: str, force_fail: set[str], out: dict, queries: list[str] | None = None, limit: int = MAX_RESULTS, budget: float = TOTAL_TIMEOUT_S) -> None:
    """Worker: walks the fallback chain and fills `out`. Runs in a thread so the caller can enforce 8 s."""
    deadline = time.monotonic() + budget - 0.5
    attempts: list[dict] = []
    try:
        with WebRouter() as router:  # type: ignore[misc]
            for provider in provider_chain():
                if time.monotonic() >= deadline:
                    break
                if provider in force_fail:
                    attempts.append({"provider": provider, "ok": False, "note": "simulated failure"})
                    out["attempts"] = attempts
                    continue
                try:
                    answered, results = search_with(router, provider, city, deadline, queries, limit)
                except Exception as exc:
                    attempts.append({"provider": provider, "ok": False, "note": type(exc).__name__})
                    out["attempts"] = attempts
                    continue
                if not results:
                    attempts.append({"provider": provider, "ok": False, "note": "no results"})
                    out["attempts"] = attempts
                    continue
                # With no Nimble key, WebRouter may route to a different backend than the one we named.
                if answered != provider:
                    attempts.append({"provider": provider, "ok": False, "note": f"routed to {answered}"})
                attempts.append({"provider": answered, "ok": True})
                out.update(results=results, provider=answered, attempts=attempts, done=True)
                return
    except Exception as exc:
        out["error"] = type(exc).__name__
    out["attempts"] = attempts
    out["done"] = False


def clinics(city: str, force_fail: set[str]) -> dict:
    if WebRouter is None:
        return fallback(city, [])
    out: dict = {}
    worker = threading.Thread(target=run_search, args=(city, force_fail, out), daemon=True)
    worker.start()
    worker.join(TOTAL_TIMEOUT_S)
    if worker.is_alive() or not out.get("done") or not out.get("results"):
        return fallback(city, out.get("attempts", []))
    details = out["attempts"]
    return {
        "city": city,
        "results": out["results"],
        "provider": out["provider"],
        "attempts": [a["provider"] for a in details],
        "attempt_details": details,
        "cached": False,
    }


def fallback(city: str, details: list[dict]) -> dict:
    cached = read_cache(city) or {"results": [], "provider": "none", "cached": True, "city": city}
    cached["attempts"] = [a["provider"] for a in details]
    cached["attempt_details"] = details
    return cached


# ---------- Exercise images ----------
# WebRouter finds pages about the exercise; we then read each page's preview image (og:image).

IMAGE_QUERIES = ["{city} hand therapy exercise", "{city} exercise how to photo"]
UA = "Mozilla/5.0 (compatible; HandRehab/1.0; +local)"
BAD_IMAGE = re.compile(r"(logo|sprite|favicon|icon|avatar|placeholder|blank|pixel|\.svg)", re.I)


class MetaImages(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.found: list[str] = []

    def handle_starttag(self, tag, attrs):
        a = {k.lower(): (v or "") for k, v in attrs}
        if tag == "meta" and a.get("property", a.get("name", "")).lower() in ("og:image", "og:image:url", "twitter:image", "twitter:image:src"):
            if a.get("content"):
                self.found.append(a["content"])
        elif tag == "link" and a.get("rel", "").lower() == "image_src" and a.get("href"):
            self.found.append(a["href"])


def page_image(url: str) -> str | None:
    """The preview image of a page, or None. Short timeout, first 400 KB only."""
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html"})
        with urllib.request.urlopen(req, timeout=3) as resp:
            if "html" not in (resp.headers.get("Content-Type") or ""):
                return None
            html = resp.read(400_000).decode("utf-8", errors="ignore")
        parser = MetaImages()
        parser.feed(html)
        for candidate in parser.found:
            full = urljoin(url, candidate.strip())
            if urlparse(full).scheme in ("http", "https") and not BAD_IMAGE.search(urlparse(full).path):
                return full
    except Exception:
        return None
    return None


def exercise_images(query: str, force_fail: set[str]) -> dict:
    if WebRouter is None:
        return {"images": [], "provider": "none", "attempts": [], "attempt_details": [], "error": "WebRouter not installed"}
    out: dict = {}
    worker = threading.Thread(target=run_search, args=(query, force_fail, out, IMAGE_QUERIES, 10, 5.0), daemon=True)
    worker.start()
    worker.join(5.0)
    results = out.get("results") or []
    details = out.get("attempts", [])
    if not results:
        return {"images": [], "provider": out.get("provider", "none"), "attempts": [a["provider"] for a in details], "attempt_details": details, "error": "search failed"}
    with ThreadPoolExecutor(max_workers=10) as pool:
        found = list(pool.map(lambda r: (r, page_image(r["url"])), results))
    images, seen = [], set()
    for r, img in found:
        # Images already named in the search result first, then the page's preview image.
        for candidate in [*r.get("images", []), img]:
            if candidate and candidate not in seen and not BAD_IMAGE.search(urlparse(candidate).path):
                seen.add(candidate)
                images.append({"image_url": candidate, "page_url": r["url"], "title": r["title"]})
    return {
        "query": query,
        "images": images,
        "provider": out["provider"],
        "attempts": [a["provider"] for a in details],
        "attempt_details": details,
    }


class Handler(BaseHTTPRequestHandler):
    def _send(self, status: int, body: dict) -> None:
        data = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:  # noqa: N802 (http.server API)
        url = urlparse(self.path)
        if url.path == "/health":
            return self._send(200, {"ok": True, "webrouter": WebRouter is not None, "chain": provider_chain()})
        if url.path == "/exercise-images":
            q = parse_qs(url.query)
            term = re.sub(r"[^\w .,'-]+", " ", (q.get("q", [""])[0]))[:80].strip()
            if not term:
                return self._send(400, {"error": "q required"})
            fail = {p.strip().lower() for p in (q.get("force_fail", [""])[0]).split(",") if p.strip()}
            return self._send(200, exercise_images(term, fail))
        if url.path != "/clinics":
            return self._send(404, {"error": "not found"})
        query = parse_qs(url.query)
        city = (query.get("city", [DEFAULT_CITY])[0] or DEFAULT_CITY).strip()[:80]
        force_fail = {p.strip().lower() for p in (query.get("force_fail", [""])[0]).split(",") if p.strip()}
        self._send(200, clinics(city, force_fail))

    def log_message(self, fmt: str, *args) -> None:
        print(f"{self.address_string()} {fmt % args}", flush=True)


def save_cache(city: str) -> None:
    result = clinics(city, set())
    if result.get("cached") or not result.get("results"):
        print("Search failed or fell back to the cache; nothing saved.", flush=True)
        sys.exit(1)
    CACHE_DIR.mkdir(exist_ok=True)
    path = CACHE_DIR / f"{slug(city)}.json"
    result["saved_at"] = time.strftime("%Y-%m-%d")
    path.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Saved {len(result['results'])} results via {result['provider']} to {path}", flush=True)


def exit_when_parent_dies() -> None:
    """The Node server keeps our stdin open. When Node stops (even abruptly), stdin closes and we quit."""
    def watch() -> None:
        try:
            while sys.stdin.read(1024):
                pass
        except Exception:
            pass
        os._exit(0)

    threading.Thread(target=watch, daemon=True).start()


if __name__ == "__main__":
    if os.environ.get("WEBROUTER_WATCH_STDIN") == "1":
        exit_when_parent_dies()
    if "--save" in sys.argv:
        save_cache(sys.argv[sys.argv.index("--save") + 1] if len(sys.argv) > sys.argv.index("--save") + 1 else DEFAULT_CITY)
    else:
        server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
        print(f"WebRouter service listening on http://127.0.0.1:{PORT} (chain: {' -> '.join(provider_chain())})", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass

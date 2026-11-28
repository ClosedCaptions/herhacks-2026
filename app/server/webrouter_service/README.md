# WebRouter service (Find care near me)

Looks up hand therapists and physiotherapy clinics with Nimble's WebRouter
(<https://github.com/Nimbleway/webrouter>). Needs Python 3.11 or newer.

## One-time setup (from the `app/` folder)

Windows (PowerShell):

    py -3.11 -m venv server\webrouter_service\.venv
    server\webrouter_service\.venv\Scripts\python -m pip install -r server\webrouter_service\requirements.txt

macOS / Linux:

    python3 -m venv server/webrouter_service/.venv
    server/webrouter_service/.venv/bin/python -m pip install -r server/webrouter_service/requirements.txt

Then `npm run dev` starts the service automatically (log lines start with `[webrouter]`).
If Python or the venv is missing, the app still works and shows the saved results.

## Keys (optional)

No key is needed: WebRouter uses Nimble's keyless tier. For full Nimble access, put
`NIMBLE_API_KEY=...` in `app/.env`. Adding `TAVILY_API_KEY=...` puts Tavily second in the fallback chain.

Fallback chain: nimble -> tavily (if keyed) -> exa-mcp -> you-mcp -> parallel-mcp (keyless).
Total search time is capped at 8 s, then the saved file in `cache/` is returned.

## Refresh the saved demo results

    server\webrouter_service\.venv\Scripts\python server\webrouter_service\service.py --save "Waterloo, Ontario"

## Exercise pictures

`GET /exercise-images?q=hook fist hand exercise` searches the web through the same fallback chain, then reads each
page's preview picture. The Node server exposes it as `POST /api/exercise-images`, and proxies a chosen picture through
`GET /api/image-proxy?url=...` (public http/https images only) so it can be cropped in the browser.

## Google Images for exercise pictures (optional)

With these two lines in `app/.env` (then restart `npm run dev`), "Find online" shows the top Google Images results as
Google ranks them. Without them it uses the WebRouter finder above.

    GOOGLE_API_KEY=...   # Google Cloud console -> enable "Custom Search API" -> Credentials -> API key
    GOOGLE_CSE_ID=...    # programmablesearchengine.google.com -> new engine, "Search the entire web", turn Image search ON

The free tier allows 100 searches a day. If Google refuses a request, the app falls back to the WebRouter finder.

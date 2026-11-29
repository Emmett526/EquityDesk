EQUITY DESK BETA 1.2.0 - READ ME
================================
Version 1.2.0-beta.1 (Beta 1.2.0). This is a beta: expect rough edges, and please report problems.


1. RESEARCH ONLY, NOT TRADING
-----------------------------
Equity Desk is a research and charting tool. It cannot place, change or cancel orders, it has no paper
trading, and it never sees your brokerage account. Order books from brokers are shown for display only.
Prices can be delayed or wrong. Nothing in the app, including the AI assistant, is
financial advice. You make your own decisions and carry your own risk.

2. INSTALL AND START
--------------------
Run EquityDesk-Setup-1.2.0-beta.1.exe (no admin needed). If SmartScreen warns: More info > Run anyway.
Or unzip the portable version and run EquityDesk.exe.
First launch asks for the display language (English, or Traditional Chinese for Hong Kong), a display name, primary market, location, time zone, primary currency and a free
AI model (Gemma 4 or gpt-oss through Ollama). Change them later in SET > Profile and SET > AI assistant;
the language is in SET > Appearance > Language / 語言. With Chinese selected, the AI assistant also replies
in Chinese, and NEWS, DESK headlines, company names and FIN company profiles come from Chinese sources first
(Yahoo 財經, RTHK 香港電台, Ming Pao 明報, Google News HK,
WSJ 華爾街日報, NYT 紐約時報中文網, BBC 中文, FT中文網), with English sources after them when there is
little Chinese coverage. Tickers, commands (DESK, MON, NVDA F8...) and file formats stay the same in every language.

Tabs (Ctrl+number): 1 DESK  2 MON  3 GP (charts)  4 FIN  5 VAL  6 QUANTS (coming soon)  7 NEWS  8 MACRO  9 SET (Help is inside SET, or press F1).
Custom indicators and custom UI are inside SET: SET > Custom (Ctrl+Shift+9).
Options panel (GP > Add > Options, or type GEX / NVDA GEX; US stocks and ETFs): net GEX, call wall, put wall,
zero gamma, max pain, expected move, put/call ratios, ATM implied volatility, and GEX / open interest by strike,
from Yahoo option chains. It follows the active chart like NEWS.
Type commands like Bloomberg: NVDA then F8, 700 HK, SPX <F10>, NVDA BOOK, NVDA FA, ASK <question>.
F1 or HELP lists every command and key.

Problems? SET > Updates and problem reports > Copy diagnostics copies the details we need (app version,
Windows version, memory, data sources, recent errors; never your keys or name). Paste it into your report.
The same box checks GitHub for a newer version; it can show a notice at start-up (switch off there).

3. YOUR FILES AND API KEYS
--------------------------
Everything the app saves stays on this PC, in:
    %APPDATA%\Equity Desk\        (for example C:\Users\<you>\AppData\Roaming\Equity Desk\)
Open it from SET > API keys and privacy > Show settings folder.

    settings.json     settings and API keys (keys encrypted, see below)
    watchlists.json   all watchlists and which one MON shows
    profile.json      name, market, time zone, currency
    skin.json         your Custom UI theme
    lang.json         display language
    fmp-cache.json    saved FMP answers (7 days) and today's FMP call count
    fred-cache.json   last FRED answer, shown when FRED can't be reached
    models\finbert\   the FinBERT model, if you downloaded it (Remove model in SET deletes it)
    yf_bridge.py      small helper the app runs with your Python for yfinance (only if you use it)
    indicators\       copies of your custom indicators
    logs\             equitydesk.log, recent errors (for Copy diagnostics)

API keys (FMP, FRED, Databento, AI providers, brokers) are stored only in settings.json on this PC, encrypted
with your Windows account (Windows DPAPI through Electron safeStorage). Another Windows user or another PC
cannot decrypt them. Keys are decrypted only inside the app's background process, are never shown in the
window, are kept out of logs, error messages and exports, and each key is only sent to the service it
belongs to. If Windows secure storage is unavailable, keys are kept in memory only and forgotten when the
app closes. SET > API keys and privacy shows the status and has "Remove all keys".

Data sources (SET > Data providers):
  Quotes, MON, DESK, charts and Options use Yahoo Finance (free, no key). If Yahoo fails and you have
    Python 3 with yfinance (pip install yfinance), the app asks yfinance for the same data instead. You can
    choose "Yahoo only" or "yfinance first" per screen. Without Python everything works as before.
  FIN uses Yahoo; an optional FMP key adds revenue segments, never live data, so the free plan's
    250 calls a day last.
  MACRO (tab 8) uses FRED, the free database of the Federal Reserve Bank of St. Louis. Get a free key at
    fredaccount.stlouisfed.org (API Keys), paste it in SET > Data providers > FRED API key, Save, Test.
  News mood uses FinBERT, a finance language model that runs on this PC after a one-time 111 MB
    download (SET > Data providers). Headlines never leave your PC. Only English headlines are scored.
    It is a rough guide, not a signal.

4. WATCHLISTS (watchlists.json)
-------------------------------
MON (tab 2) shows one of your watchlists, Main by default; pick another from the list at the top of MON.
MON and the watchlist panels are linked: adding or removing a ticker in one changes the other.
All lists live in one file, watchlists.json. MON > Edit .json opens it in your text editor; when you save,
the app picks up the change within about 2 seconds.

    {
      "monitor": "Main",
      "lists": [
        { "name": "Main",  "symbols": ["NVDA", "ARM", "0700.HK"] },
        { "name": "Asia",  "symbols": ["9988.HK", "7203.T", "2330.TW"] }
      ]
    }

  monitor   the list MON shows (its name or id)
  lists     each list has a name and symbols (Yahoo-style tickers: 0700.HK, 7203.T, ^GSPC, EURUSD=X)
The app adds an "id" to each list and uses "syms" when it saves; both spellings are read.

Import .json / Export .json (in MON and in each watchlist panel) use this shape:
    { "name": "Main", "symbols": ["ARM", "NVDA"] }
Import also reads a plain array ["ARM", "NVDA"], a whole watchlists.json, and .txt/.csv lists.
In a text file, name:{ ARM NVDA } becomes a list called "name". A bare number like 700 gets your
primary market's suffix (0700.HK for Hong Kong); "700 HK" style codes work too.

5. LEGACY: OPEN PICKS.JSON
--------------------------
The "Open picks.json" button on DESK is left over from an early version. It reads an old ideas-file
format that nothing produces any more, so it is not documented and can be ignored. It will be removed
in a later version.

6. VALUATION (tab 5 VAL)
------------------------
Type a ticker with VAL (for example NVDA VAL or 700 HK VAL), or DCF to open straight on the DCF page.
FIN and VAL follow the active chart by default (box at the top: Active chart / Symbol). Typing a ticker
switches to Symbol, so it stays put until you pick Active chart again.
  Summary        estimated intrinsic value, upside/downside and the bear / base / bull range
  DCF            10-year model of revenue and FCF margin. Change growth (year 1 and 5), FCF margin, discount rate and terminal
                 growth in the boxes (Reset puts them back); sensitivity grid below
  Relative       P/E, P/S, P/FCF and EV/EBITDA now against the stock's own history
  Discount rate  WACC step by step (risk-free rate 4.25%, equity risk premium 5%, beta from Yahoo)
  Forecasts      analyst price targets and revenue / EPS estimates where Yahoo has them (the
                 technicals rating is in FIN > Estimates)
  Fundamentals   profitability, solvency and an economic moat check (Wide / Narrow / None found)
Data comes from Yahoo Finance. These are simple models for research, not advice.

7. CUSTOM INDICATORS (SET > Custom > Indicators)
------------------------------------------------
Import a .py or .c file. Header lines set its name and inputs:
    @name      display name
    @pane      overlay (on the price chart) or separate (lower pane)
    @outputs   names of the lines it returns, space separated (up to 8)
    @param     name default            (one line per input, editable on the chart)
    @level     30 70                   (horizontal guide lines)
    @plot      name line|hist|step|dots
    @palette   name #hex #hex ...

Python (uses your installed Python 3):
    # @name RSI 14
    # @pane separate
    # @outputs rsi
    # @param length 14
    # @level 30 70
    def compute(bars, params):
        # bars: dict of lists time, open, high, low, close, volume
        # return one list, a list of lists, or {name: list}; use None for "no value"
        ...

C (compiled once with gcc, clang or tcc; set paths in SET if needed):
    // @name Bollinger 20
    // @outputs mid upper lower
    // @param length 20
    // @param mult 2
    void compute(int n, const double *open, const double *high, const double *low,
                 const double *close, const double *volume, const double *params,
                 double **out)   /* out[k][i], pre-filled with NAN */
    { ... }

Imported code runs as a normal program on your PC. Only import files you trust.

8. CUSTOM UI (SET > Custom > UI)
--------------------------------
Change the look only: colours, font, text size, corner radius, gradients, small shadows, and the order of
the nine tabs. Tabs can't be renamed, removed or added, and app functions can't be changed. Anything that
is not a look change (hiding or moving things, new text, scripts, web links, @import, huge shadows,
invisible text) is ignored, and the app lists what it ignored. Reset to default, or type RESETUI.

Use the colour pickers, or import a theme file:

HTML + CSS (only the <style> part is used; @name and @tabs go in a comment):
    <!-- @name Ocean   @tabs DESK MON GP FIN VAL QUANTS NEWS SET HELP -->
    <style>
    :root { --amb: #00c2ff; --yel: #7fffd4; --bg: #020b14; }
    #fkeys button.on { background: linear-gradient(90deg, #00c2ff, #0077ff); }
    .card2 { border-radius: 8px; box-shadow: 0 0 6px #00c2ff55; }
    </style>

Python or C: the program prints one line of JSON:
    {"name": "Ocean", "colors": {"amb": "#00c2ff", "bg": "#020b14"}, "font": "Cascadia Mono, Consolas",
     "fontSize": 13, "radius": 6, "tabs": ["DESK","MON","GP","FIN","VAL","QUANTS","NEWS","SET","HELP"],
     "css": "#fkeys button.on { background: #00c2ff; }"}

  colors     bg, panel, panel2, panel3, line, line0, line2, line3, ink (text), ink2, hi, mut (muted),
             amb (accent), amb2, yel (highlight), up, dn, blu, hdr (header bars), hdrInk, tint, tint2
  fontSize   11 to 16      radius   0 to 10
  css        allowed properties: color, background (colour or gradient), background-image (gradient),
             border colours, border-radius, box-shadow, text-shadow, font-family, font-weight,
             font-style, letter-spacing, text-transform, text-decoration, caret/accent/outline colours

9. NOT AFFILIATED
-----------------
Equity Desk is an independent personal project. It is not affiliated with, endorsed by, sponsored by or
connected to any of the companies or projects it mentions or connects to, including the New York Stock
Exchange (NYSE / Intercontinental Exchange), Nasdaq, Interactive Brokers (IBKR), Yahoo / Yahoo Finance,
Google (Gemma 4), OpenAI (gpt-oss, ChatGPT), Anthropic (Claude), Financial Modeling Prep, Databento, Futu /
moomoo, Longbridge, Tiger Brokers, Charles Schwab, Ollama, TradingView or Bloomberg. Their names and
trademarks belong to their owners and are used only to say which service a feature connects to. The look
is inspired by professional terminals; no third-party code, logos or content are copied, apart from the
open-source libraries listed in THIRD-PARTY-NOTICES.txt.
Market data, news, filings and AI models come from those services under their own terms. Following those
terms (for example Yahoo's, the Gemma terms of use, or a data vendor's licence) is the user's
responsibility. Names are used for a personal, non-commercial project in the author's view as fair use;
this note is not legal advice.

10. LICENCE
----------
Free for personal, non-commercial use only. No commercial use. See LICENSE-EquityDesk.txt. The included
open-source components keep their own licences (LICENSE, LICENSES.chromium.html, THIRD-PARTY-NOTICES.txt).

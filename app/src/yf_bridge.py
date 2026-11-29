# yfinance backup source for Equity Desk
# one JSON request per line on stdin, one JSON answer per line on stdout
import sys, json, math, re

SYM = re.compile(r'^[A-Z0-9.\-^=]{1,15}$')
PERIODS = {'1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y', '10y', 'ytd', 'max'}
INTERVALS = {'1m', '2m', '5m', '15m', '30m', '60m', '90m', '1h', '1d', '5d', '1wk', '1mo', '3mo'}


def num(v):
    try:
        v = float(v)
        return None if math.isnan(v) or math.isinf(v) else v
    except Exception:
        return None


def check_sym(s):
    s = str(s or '').upper()
    if not SYM.match(s):
        raise ValueError('bad symbol')
    return s


# bars
def bars(yf, req):
    s = check_sym(req.get('sym'))
    period, interval = str(req.get('period')), str(req.get('interval'))
    if period not in PERIODS or interval not in INTERVALS:
        raise ValueError('bad period or interval')
    df = yf.Ticker(s).history(period=period, interval=interval, auto_adjust=False, actions=False)
    out = []
    for ts, r in df.iterrows():
        o, h, l, c = num(r.get('Open')), num(r.get('High')), num(r.get('Low')), num(r.get('Close'))
        if o is None or c is None:
            continue
        out.append({'time': int(ts.timestamp()), 'open': o, 'high': h if h is not None else max(o, c), 'low': l if l is not None else min(o, c), 'close': c, 'volume': num(r.get('Volume')) or 0})
    if not out:
        raise ValueError('empty series')
    return out


# quote
def quote(yf, req):
    s = check_sym(req.get('sym'))
    t = yf.Ticker(s)
    fi = t.fast_info
    g = lambda k: num(fi[k]) if k in fi else None
    price, prev = g('lastPrice'), g('previousClose') or g('regularMarketPreviousClose')
    if price is None:
        raise ValueError('no price for ' + s)
    return {'symbol': s, 'price': price, 'prev': prev, 'chg': price - prev if prev else None, 'pct': (price / prev - 1) * 100 if prev else None,
            'high': g('dayHigh'), 'low': g('dayLow'), 'vol': g('lastVolume'), 'currency': fi['currency'] if 'currency' in fi else None}


# option chain in Yahoo v7 shape (only the fields Options uses)
def options(yf, req):
    s = check_sym(req.get('sym'))
    days = max(1, min(400, int(req.get('days') or 60)))
    t = yf.Ticker(s)
    import datetime as dt
    now = dt.datetime.now(dt.timezone.utc)
    exps = []
    for e in (t.options or [])[:24]:
        d = dt.datetime.strptime(e, '%Y-%m-%d').replace(tzinfo=dt.timezone.utc)
        if (d - now).days <= days:
            exps.append((e, int(d.timestamp())))
    exps = exps[:12]
    if not exps:
        raise ValueError('no option expirations for ' + s)

    def rows(df):
        out = []
        for _, r in df.iterrows():
            out.append({'strike': num(r.get('strike')), 'openInterest': num(r.get('openInterest')) or 0, 'volume': num(r.get('volume')) or 0,
                        'impliedVolatility': num(r.get('impliedVolatility')) or 0, 'bid': num(r.get('bid')), 'ask': num(r.get('ask')), 'lastPrice': num(r.get('lastPrice'))})
        return [x for x in out if x['strike'] is not None]
    chains = []
    for e, ts in exps:
        c = t.option_chain(e)
        chains.append({'expirationDate': ts, 'calls': rows(c.calls), 'puts': rows(c.puts)})
    spot = None
    try:
        spot = num(t.fast_info['lastPrice'])
    except Exception:
        pass
    return {'spot': spot, 'chains': chains}


def main():
    try:
        import yfinance as yf
        ver = getattr(yf, '__version__', '?')
    except Exception as e:
        print(json.dumps({'id': 0, 'error': 'yfinance is not installed: ' + str(e)[:200]}), flush=True)
        return
    print(json.dumps({'id': 0, 'ok': True, 'version': ver, 'python': sys.version.split()[0]}), flush=True)
    ops = {'bars': bars, 'quote': quote, 'options': options}
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        rid = None
        try:
            req = json.loads(line)
            rid = req.get('id')
            op = ops.get(req.get('op'))
            if not op:
                raise ValueError('unknown op')
            print(json.dumps({'id': rid, 'out': op(yf, req)}), flush=True)
        except Exception as e:
            print(json.dumps({'id': rid, 'error': str(e)[:300]}), flush=True)


if __name__ == '__main__':
    main()

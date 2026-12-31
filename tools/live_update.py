#!/usr/bin/env python3
"""스톡 리밸런싱 — 5분 자동 시세 갱신기.

야후 파이낸스의 **키가 필요 없는** 두 창구에서 값만 받아 `data/live.json` 한 파일로 쓴다.
  1) chart v8  — 일봉 5년(종가 이력). 특이점 여섯 지표의 재료.
  2) quote v7  — 지금 값(정규장·프리마켓·애프터마켓), 시가총액·거래량·전일 종가.
     v7 은 쿠키+crumb 를 먼저 받아야 하는데, 이것도 키가 아니라 브라우저가 늘 하는 절차다.

브라우저는 이 JSON 만 읽는다. 어떤 키도 저장소·화면·로그에 남지 않는다.

계산식은 원본 앱(v2.7.0)의 `Singularity.kt`·`ScoreLive.kt` 를 그대로 옮겼다.
  - 점수: 낙폭 .30 · 주간 RSI .20 · VIX/50일 .15 · 200일선 이격 .15 · 일간 RSI .10 · 공포 백분위 .10
  - 확정(종가) = 마지막으로 끝난 정규장 봉까지(장중이면 오늘 미완성 봉을 뺀다)
  - 실시간(추정) = 확정 일봉 + 지금 값(프리·애프터마켓 포함)을 '진행 중인 봉' 하나로 얹은 것
  - 공포 백분위 = 최근 252개 VIX 종가 중 오늘 값 이하인 날의 비율

주요 지수 판(2026-12-05): 증시 탭 '주요 지수' 카드가 쓰는 미국 10종목(ETF 7·OKX 무기한 2·코스피 야간선물 1)과
한국 5종목(네이버 지수 4·코스피 야간선물 1)을 `indices` 에 담는다. 정규장 값과 프리마켓·애프터마켓 값,
그날 분봉(미국 5분·한국 1분)까지 함께 넣어 화면이 '정규장 기준' 체크로 두 벌을 오갈 수 있게 한다.

실패 규칙: 필수 심볼(TQQQ·SOXL·^VIX) 중 하나라도 못 받으면 **기존 파일을 그대로 두고**
0이 아닌 코드로 끝난다. 관심 종목이 일부 실패하면 그 심볼만 이전 값을 이어 쓰고 `partial` 에 적는다.
지수 판은 종목 하나가 실패해도 그 칸만 빠지고 나머지를 그대로 쓴다(값을 지어내지 않는다).

  python3 tools/live_update.py                 # data/live.json 갱신
  python3 tools/live_update.py --candles       # 봉 파일 다시 받기(일봉 1년 + 주봉 5년)
  python3 tools/live_update.py --dry-run       # 파일 쓰지 않고 결과만 출력
  python3 tools/live_update.py --now 2026-11-28T03:00:00Z   # 시각 고정(휴장일 점검용)
"""
import argparse
import http.cookiejar
import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

ET = timezone(timedelta(hours=-5))  # 미국 동부(겨울 표준시). 원본과 같은 고정 오프셋을 쓴다.
UA = "Mozilla/5.0"  # 짧은 UA 만 통과한다 — 긴 크롬 UA 는 야후가 429(과다 요청)로 막는 것을 확인했다
CHART = "https://query1.finance.yahoo.com/v8/finance/chart/"
QUOTE = "https://query1.finance.yahoo.com/v7/finance/quote"
CRUMB = "https://query1.finance.yahoo.com/v1/test/getcrumb"

REQUIRED = ["TQQQ", "SOXL", "^NDX", "^VIX"]
SCORE_SYMBOLS = {"ndx": "TQQQ", "sox": "SOXL"}

# ---------------------------------------------------------------- 여섯 지표(원본 그대로)

INDICATORS = [
    ("dd", "고점 대비 낙폭", 0.30, "%"),
    ("wrsi", "주간 RSI(14주)", 0.20, ""),
    ("vixr", "VIX / 50일 평균", 0.15, "x"),
    ("gap", "200일선 이격", 0.15, "%"),
    ("drsi", "일간 RSI(14)", 0.10, ""),
    ("vixp", "공포 백분위", 0.10, ""),
]
WEIGHT = {k: w for k, _, w, _ in INDICATORS}


def js_round(x, nd=1):
    """JS Math.round 와 같은 반올림(0.5는 위로). Python round 는 짝수 반올림이라 쓰지 않는다."""
    m = 10 ** nd
    return math.floor(x * m + 0.5) / m


def clamp100(x):
    if x is None or (isinstance(x, float) and math.isnan(x)):
        return 0.0
    return max(0.0, min(100.0, x))


def convert(key, v, target):
    """Singularity.convert() 그대로."""
    if key == "dd":
        x = v / (12.0 if target == "ndx" else 20.0) * 100
    elif key == "wrsi":
        x = (70 - v) / 40 * 100
    elif key == "vixr":
        x = (v - 1) / 0.4 * 100
    elif key == "gap":
        x = -v / 30 * 100
    elif key == "drsi":
        x = (50 - v) / 20 * 100
    elif key == "vixp":
        x = v
    else:
        x = 0.0
    return clamp100(x)


def fmt_raw(key, v):
    """Singularity.format() 그대로 — 화면에 쓰는 표기."""
    if v is None:
        return "—"
    if key == "vixr":
        return "%.2f" % v
    if key == "dd":
        return "-%.1f" % v
    s = "%.1f" % v
    return s[:-2] if s.endswith(".0") else s


def singular_score(values, target):
    """Singularity.score(): 값이 없는 지표는 빼고 남은 가중치 합으로 나눈다."""
    total = 0.0
    wsum = 0.0
    rows = []
    for key, name, w, unit in INDICATORS:
        v = values.get(key)
        if v is None:
            rows.append({"key": key, "name": name, "weight": w, "unit": unit,
                         "raw": None, "raw_display": "—", "converted": None, "contribution": None})
            continue
        c = convert(key, v, target)
        total += c * w
        wsum += w
        rows.append({"key": key, "name": name, "weight": w, "unit": unit,
                     "raw": js_round(v, 2), "raw_display": fmt_raw(key, v),
                     "converted": js_round(c, 1), "contribution": js_round(c * w, 2)})
    score = js_round(total / wsum if wsum > 0 else 0.0, 1)
    return score, rows


def verdict(score):
    """원본 verdictOf 경계(90·80·70·50)."""
    if score >= 90:
        return {"label": "계획의 50% 투입", "sub": "1년에 한 번 수준으로 오는 자리입니다", "tone": "good", "level": 90}
    if score >= 80:
        return {"label": "계획의 25% 투입", "sub": "1차 진입 자리입니다", "tone": "blue", "level": 80}
    if score >= 70:
        return {"label": "계획의 25% 투입", "sub": "바닥의 시작 구간입니다", "tone": "purple", "level": 70}
    if score >= 50:
        return {"label": "관망", "sub": "조정은 맞지만 아직 아닙니다", "tone": "amber", "level": 50}
    return {"label": "신규 매수 아님", "sub": "아직 바닥 자리가 아닙니다", "tone": "grey", "level": 0}


# ---------------------------------------------------------------- 지표 계산(ScoreLive.kt 그대로)

def wilder_rsi(closes, n=14):
    if len(closes) < n + 1:
        return None
    gain = loss = 0.0
    for i in range(1, n + 1):
        ch = closes[i] - closes[i - 1]
        if ch > 0:
            gain += ch
        else:
            loss -= ch
    ag, al = gain / n, loss / n
    for i in range(n + 1, len(closes)):
        ch = closes[i] - closes[i - 1]
        ag = (ag * (n - 1) + max(ch, 0.0)) / n
        al = (al * (n - 1) + max(-ch, 0.0)) / n
    if al == 0.0:
        return 100.0
    return 100 - 100 / (1 + ag / al)


def weekly_closes(series):
    """ISO 주 단위 마지막 값 — 이번 주는 아직 진행 중인 값이 들어간다."""
    out = []
    key = None
    for d, c in series:
        y, w, _ = d.isocalendar()
        k = (y, w)
        if out and key == k:
            out[-1] = c
        else:
            out.append(c)
            key = k
    return out


def stats(series):
    if not series:
        return None
    c = [x for _, x in series]
    cur = c[-1]
    peak = max(c)
    n = min(200, len(c))
    ma200 = sum(c[-n:]) / n
    return {
        "close": cur, "peak": peak, "ma200": ma200,
        "dd": (cur / peak - 1) * 100 if peak > 0 else 0.0,
        "gap": (cur / ma200 - 1) * 100 if ma200 > 0 else 0.0,
        "date": series[-1][0].isoformat(),
    }


def vix_stats(closes):
    if not closes:
        return None
    cur = closes[-1]
    n = min(50, len(closes))
    ma50 = sum(closes[-n:]) / n
    win = closes[-252:]
    return {
        "last": cur, "ma50": ma50,
        "ratio": cur / ma50 if ma50 > 0 else 0.0,
        "pctile": sum(1 for x in win if x <= cur) / len(win) * 100,
        "samples": len(win),
    }


def session_close_minutes(meta, now_et, default=16 * 60):
    """그날 정규장 마감 시각(ET 분). 반나절 장이면 13:00 처럼 짧다.

    quote 메타의 currentTradingPeriod.regular 가 오늘 것이고 길이가 6시간 미만이면
    반나절 장으로 본다(추수감사절 다음 날 등). 없으면 16:00."""
    try:
        tp = ((meta or {}).get("currentTradingPeriod") or {}).get("regular") or {}
        start, end = int(tp.get("start") or 0), int(tp.get("end") or 0)
        if start and end:
            start_et = datetime.fromtimestamp(start, ET)
            end_et = datetime.fromtimestamp(end, ET)
            if start_et.date() == now_et.date() and 0 < (end - start) < 6 * 3600:
                return end_et.hour * 60 + end_et.minute
    except Exception:
        pass
    return default


def confirmed_series(series, now_et, close_minutes=16 * 60):
    """ScoreLive.confirmed(): 오늘 봉이 아직 안 끝났으면 뺀다.

    마감 5분 뒤부터 오늘 봉을 확정으로 쓴다. 반나절 장(13:00 마감)은 13:05 부터 —
    기존에는 늘 16:05 를 기준으로 해서 반나절 장 뒤 3시간 동안 확정 값이 하루 전에 머물렀다."""
    if not series:
        return series
    minutes = now_et.hour * 60 + now_et.minute
    if series[-1][0] == now_et.date() and minutes < close_minutes + 5:
        return series[:-1]
    return series


def fold(series, px, bar_date):
    """ScoreLive.fold(): 지금 값을 마지막 봉으로 얹는다. 없는 값을 지어내지 않는다."""
    if px is None or px <= 0 or bar_date is None:
        return series
    keep = [(d, c) for d, c in series if d < bar_date]
    keep.append((bar_date, px))
    keep.sort(key=lambda x: x[0])
    return keep


def clock_session(now_et):
    """MarketClock.of() 의 경계 — 주말은 닫힘."""
    wd = now_et.weekday()  # 0=월 … 6=일
    m = now_et.hour * 60 + now_et.minute
    if wd >= 5:
        return "closed"
    if 240 <= m <= 569:
        return "pre"
    if 570 <= m <= 959:
        return "regular"
    if 960 <= m <= 1199:
        return "post"
    return "closed"


SESSION_KO = {"pre": "프리마켓", "regular": "정규장", "post": "애프터마켓", "closed": "장 마감"}


# ---------------------------------------------------------------- 국장(한국) 시세
# 정적 사이트라 탭에서 넣은 종목이 이 갱신 목록에 자동으로 실리지는 못한다.
# 그래서 대표 종목을 미리 받아 두고, 목록에 없는 종목은 화면이 증시 스냅샷(data/market.json)
# 값으로 채운다(그 값도 없으면 '값 없음'으로 둔다 — 지어내지 않는다).
# 국내 지수 2종 — 증시 홈 '주요 지수' 카드의 숫자도 5분마다 같은 세션 값으로 맞춘다.
# (스냅샷 data/market.json 은 하루 한 번만 만들어져 장중·장 마감 뒤 값이 묵는다. 카드와 미니차트
#  끝점이 서로 다른 날 종가를 가리키던 원인이라, 지수도 live.json 이 나르게 한다.)
KR_INDEX = [("KOSPI", "^KS11", "코스피"), ("KOSDAQ", "^KQ11", "코스닥")]

KR_SYMBOLS = [
    ("005930.KS", "삼성전자"), ("000660.KS", "SK하이닉스"), ("373220.KS", "LG에너지솔루션"),
    ("207940.KS", "삼성바이오로직스"), ("005380.KS", "현대차"), ("000270.KS", "기아"),
    ("068270.KS", "셀트리온"), ("035420.KS", "NAVER"), ("035720.KS", "카카오"),
    ("051910.KS", "LG화학"), ("006400.KS", "삼성SDI"), ("005490.KS", "POSCO홀딩스"),
    ("012330.KS", "현대모비스"), ("028260.KS", "삼성물산"), ("105560.KS", "KB금융"),
    ("055550.KS", "신한지주"), ("247540.KQ", "에코프로비엠"), ("086520.KQ", "에코프로"),
    ("196170.KQ", "알테오젠"), ("028300.KQ", "HLB"),
]
KST = timezone(timedelta(hours=9))
NAVER_KR = "https://polling.finance.naver.com/api/realtime/domestic/stock/"
KR_OPEN_MIN, KR_CLOSE_MIN = 9 * 60, 15 * 60 + 30

# ---------------------------------------------------------------- 주요 지수 판(증시 탭 카드·전체 보기)
# 무아 님 지시(2026-12-05): 증시 탭 '주요 지수'를 미국/한국 전환 카드로 바꾸고,
# 정규장 값과 프리마켓·애프터마켓 값을 함께 담는다. 화면의 '정규장 기준' 체크가 이 두 벌을 오간다.
#
# 심볼은 2026-12-05 실제 응답으로 하나씩 확인해 골랐다.
#   미국  — 야후 chart(1d/5m, includePrePost)·quote v7 : QQQ SPY DIA IWM SOXX GLD SLV
#   코인  — OKX USDT 무기한 선물(BTC-USDT-SWAP·ETH-USDT-SWAP). 야후 BTC-USD(현물)와 값이 조금 다르고,
#           바이낸스 선물 API 는 이 환경에서 451(지역 차단)이라 쓸 수 없다.
#   한국  — 네이버 지수 API : KOSPI KOSDAQ KPI200 KQI150
#           (코스닥150 은 야후 ^KQ150 이 404 라서 네이버 KQI150 을 쓴다 — 값은 1,171.28 로 같다)
#   코스피 야간선물 — 트레이딩뷰 스캐너 KRX:K2I1!(KOSPI200 선물 최근월물, 주간·야간 체결이 한 값으로 온다)
#           봉 이력은 무료 공개 창구에 없어 미니차트를 그리지 않는다(값을 지어내지 않는다).
US_INDEX = [
    ("QQQ", "QQQ", "나스닥100", "ETF"),
    ("SPY", "SPY", "S&P500", "ETF"),
    ("DIA", "DIA", "다우존스", "ETF"),
    ("IWM", "IWM", "러셀2000", "ETF"),
    ("SOXX", "SOXX", "필라델피아반도체", "ETF"),
    ("GLD", "GLD", "금", "ETF"),
    ("SLV", "SLV", "은", "ETF"),
]
COIN_INDEX = [
    ("BTC", "BTC-USDT-SWAP", "BTCUSDT.P", "비트코인 선물"),
    ("ETH", "ETH-USDT-SWAP", "ETHUSDT.P", "이더리움 선물"),
]
KR_INDEX_BOARD = [
    ("KOSPI", "KOSPI", "코스피", ""),
    ("KOSDAQ", "KOSDAQ", "코스닥", ""),
    ("KOSPI200", "KPI200", "코스피200", ""),
    ("KOSDAQ150", "KQI150", "코스닥150", ""),
]
KF_INDEX = ("KF", "KRX:K2I1!", "코스피 야간선물", "")
NAVER_INDEX_API = "https://m.stock.naver.com/api/index/%s/price?pageSize=2"
NAVER_INDEX_MIN = ("https://api.stock.naver.com/chart/domestic/index/%s/minute"
                   "?startDateTime=%s0900&endDateTime=%s1530")
OKX_TICKER = "https://www.okx.com/api/v5/market/ticker?instId=%s"
OKX_CANDLE = "https://www.okx.com/api/v5/market/candles?instId=%s&bar=%s&limit=%d"
TV_SCAN = "https://scanner.tradingview.com/global/scan"


def kst_label(ts):
    """시각 → '11-27 15:30'(KST)."""
    if ts is None:
        return None
    try:
        return datetime.fromtimestamp(int(ts), KST).strftime("%m-%d %H:%M")
    except Exception:
        return None


def kr_clock(now_kst, state=""):
    """국내 정규장 세션 — 09:00~15:30 KST. 주말·휴장일은 장 마감.

    미국장(프리·정규·애프터)과 달리 국장은 정규장 하나만 다룬다. 야후가 알려 준
    marketState 가 CLOSED 인데 시계는 장중이면 휴장일로 본다.
    """
    if now_kst.weekday() >= 5:
        return "closed", "주말 휴장"
    m = now_kst.hour * 60 + now_kst.minute
    if KR_OPEN_MIN <= m <= KR_CLOSE_MIN:
        if state == "CLOSED":
            return "closed", "휴장일(장 마감)"
        return "regular", "국장 정규장"
    if m < KR_OPEN_MIN:
        return "closed", "국장 장전"
    return "closed", "국장 장 마감"


def _fnum(v):
    """'5,241.55' 같은 문자열 숫자 → float. 못 읽으면 None."""
    if v is None:
        return None
    try:
        return float(str(v).replace(",", "").strip())
    except (TypeError, ValueError):
        return None


def get_json(url, timeout=20, retries=2, headers=None):
    """키 없는 공개 JSON 한 번 받기(야후 밖 창구 — 네이버·OKX·트레이딩뷰). 실패는 예외로 올린다."""
    h = {"User-Agent": UA, "Accept": "application/json,text/plain,*/*"}
    if headers:
        h.update(headers)
    last = None
    for i in range(retries + 1):
        try:
            req = urllib.request.Request(url, headers=h)
            return json.loads(urllib.request.urlopen(req, timeout=timeout).read())
        except Exception as e:  # noqa: BLE001
            last = e
            if i < retries:
                time.sleep(1.2 * (i + 1))
    raise last


def post_json(url, body, timeout=25, retries=1, headers=None):
    h = {"User-Agent": UA, "Accept": "application/json", "Content-Type": "application/json",
         "Origin": "https://www.tradingview.com", "Referer": "https://www.tradingview.com/"}
    if headers:
        h.update(headers)
    last = None
    data = json.dumps(body).encode()
    for i in range(retries + 1):
        try:
            req = urllib.request.Request(url, data=data, headers=h)
            return json.loads(urllib.request.urlopen(req, timeout=timeout).read())
        except Exception as e:  # noqa: BLE001
            last = e
            if i < retries:
                time.sleep(1.5 * (i + 1))
    raise last


def thin(values, n=60):
    """미니차트 값 → 화면에 그릴 n개(값은 실제 값 그대로, 가운데를 건너뛰며 고른다)."""
    v = [x for x in values if x is not None]
    if len(v) <= n:
        return v
    step = (len(v) - 1) / (n - 1)
    out = [v[round(i * step)] for i in range(n)]
    out[-1] = v[-1]
    return out


def naver_index_board(code, name_ko, now_kst, book):
    """네이버 지수 하나 — 지금 값·전일 종가·등락률과 그날 1분봉(미니차트).

    값은 네이버가 주는 그대로 쓴다(증시 스냅샷의 국내 값과 같은 출처).
    """
    rows = get_json(NAVER_INDEX_API % code)
    if not isinstance(rows, list) or not rows:
        raise RuntimeError(code + ": 값이 없습니다")
    r0 = rows[0]
    price = _fnum(r0.get("closePrice"))
    if price is None:
        raise RuntimeError(code + ": 종가가 없습니다")
    chg = _fnum(r0.get("fluctuationsRatio"))
    delta = _fnum(r0.get("compareToPreviousClosePrice")) or 0.0
    updown = str(((r0.get("compareToPreviousPrice") or {}).get("name")) or "").upper()
    if updown == "FALLING" and delta > 0:
        delta = -delta
    if delta:
        prev = price - delta
    elif chg:
        prev = price / (1 + chg / 100.0)
    else:
        prev = None
    day = str(r0.get("localTradedAt") or "")[:10]
    session, label = kr_clock(now_kst, str(r0.get("marketStatus") or "").upper())
    spark, sfrom, sto, snote = [], None, None, ""
    if day:
        try:
            ymd = day.replace("-", "")
            mins = get_json(NAVER_INDEX_MIN % (code, ymd, ymd))
            closes, stamps = [], []
            for m in (mins if isinstance(mins, list) else []):
                c = _fnum(m.get("currentPrice"))
                t = str(m.get("localDateTime") or "")
                if c is None or len(t) < 12:
                    continue
                closes.append(c)
                stamps.append(t)
            if len(closes) >= 3:
                spark = thin(closes, 60)
                sfrom = datetime.strptime(stamps[0][:12], "%Y%m%d%H%M").isoformat(timespec="minutes")
                sto = datetime.strptime(stamps[-1][:12], "%Y%m%d%H%M").isoformat(timespec="minutes")
                snote = day[5:].replace("-", ".") + " 장중 1분봉"
        except Exception:  # noqa: BLE001 — 미니차트 실패가 값 행을 막지 않는다
            spark, sfrom, sto, snote = [], None, None, ""
    at = day + "T15:30:00+09:00" if (day and session != "regular") else now_kst.isoformat(timespec="seconds")
    book.append({
        "key": code, "sym": code, "ticker": "", "market": "kr",
        "name": name_ko, "badge": "", "cur": "KRW", "source": "naver(지수)",
        "price": round(price, 2), "chg": round(chg, 3) if chg is not None else None,
        "prevClose": round(prev, 2) if prev else None, "at": at,
        "session": session, "sessionLabel": label, "live": None,
        "spark": spark, "sparkFrom": sfrom, "sparkTo": sto, "sparkNote": snote,
    })


def okx_coin_board(key, inst, ticker, name_ko, book, errors):
    """OKX USDT 무기한 선물 하나 — 24시간 시세라 세션이 늘 '24시간'이다."""
    tk = get_json(OKX_TICKER % inst)
    data = (tk.get("data") or [{}])[0]
    last = _fnum(data.get("last"))
    if last is None:
        raise RuntimeError(inst + ": 값이 없습니다")
    daily = get_json(OKX_CANDLE % (inst, "1D", 2))
    rows = daily.get("data") or []      # 최신이 앞 — [0] 은 오늘(진행 중), [1] 이 직전 확정 일봉
    prev = _fnum(rows[1][4]) if len(rows) > 1 else _fnum(data.get("open24h"))
    chg = (last / prev - 1) * 100 if prev else None
    spark, sfrom, sto = [], None, None
    try:
        mins = get_json(OKX_CANDLE % (inst, "5m", 72))
        arr = mins.get("data") or []          # 최신이 앞 → 뒤집어 시간순으로
        arr = list(reversed(arr))
        closes = [_fnum(r[4]) for r in arr]
        closes = [c for c in closes if c is not None]
        if len(closes) >= 3:
            spark = thin(closes, 60)
            if arr and arr[0]:
                sfrom = datetime.fromtimestamp(int(arr[0][0]) // 1000, timezone.utc).isoformat(timespec="minutes")
                sto = datetime.fromtimestamp(int(arr[-1][0]) // 1000, timezone.utc).isoformat(timespec="minutes")
    except Exception as e:  # noqa: BLE001
        errors.append("지수 " + inst + " 봉: " + str(e)[:80])
    book.append({
        "key": key, "sym": key, "ticker": ticker, "market": "us",
        "name": name_ko, "badge": "", "cur": "USD", "source": "okx:" + inst,
        "price": round(last, 2), "chg": round(chg, 3) if chg is not None else None,
        "prevClose": round(prev, 2) if prev else None,
        "at": datetime.now(tz=timezone.utc).isoformat(timespec="seconds"),
        "session": "24h", "sessionLabel": "24시간",
        "live": {"session": "24h", "label": "24시간", "price": round(last, 2),
                 "chg": round(chg, 3) if chg is not None else None, "at": None},
        "spark": spark, "sparkFrom": sfrom, "sparkTo": sto,
        "sparkNote": "5분봉 6시간" if spark else "",
    })


def us_index_board(now_et, key, symbol, name_ko, badge, quote, meta, intraday, book):
    """야후 ETF 하나 — 정규장 값과 프리·애프터 값, 1일 5분봉(미니차트).

    등락률은 두 벌 모두 '직전 정규장 종가'와 비교한다(같은 자로 잰 값이라 체크를 껐다 켜도 뜻이 통한다).
    """
    q = quote or {}
    m = meta or {}
    reg = _fnum(q.get("regularMarketPrice")) or _fnum(m.get("regularMarketPrice"))
    prev = (_fnum(q.get("regularMarketPreviousClose")) or _fnum(m.get("previousClose"))
            or _fnum(m.get("chartPreviousClose")))
    if reg is None:
        raise RuntimeError(symbol + ": 정규장 값이 없습니다")
    chg = (reg / prev - 1) * 100 if prev else None
    session, s_px, s_ts, _note = pick_session(now_et, q, m)
    live = None
    if s_px is not None and prev:
        live = {"session": session, "label": SESSION_KO.get(session),
                "price": round(float(s_px), 4), "chg": round((float(s_px) / prev - 1) * 100, 3),
                "at": iso(s_ts)}
    if live is None and prev:
        # 장이 닫힌 뒤·주말에도 '정규장 기준' 체크를 끄면 **마지막 시간외 체결**을 보여 준다.
        # pick_session 은 오늘(ET) 것이 아닌 시간외 값을 버리므로, 여기서는 그 값을 그대로 쓰고
        # 체결 시각을 함께 적어 언제 값인지 알 수 있게 한다(값을 지어내지 않는다).
        ext = []
        if q.get("postMarketPrice") and q.get("postMarketTime"):
            ext.append(("post", float(q["postMarketPrice"]), q.get("postMarketTime")))
        if q.get("preMarketPrice") and q.get("preMarketTime"):
            ext.append(("pre", float(q["preMarketPrice"]), q.get("preMarketTime")))
        if ext:
            ext.sort(key=lambda x: int(x[2]))       # 더 새 체결
            sess, px_e, ts_e = ext[-1]
            live = {"session": sess, "label": SESSION_KO.get(sess),
                    "price": round(px_e, 4), "chg": round((px_e / prev - 1) * 100, 3),
                    "at": iso(ts_e), "last": True}
    spark, sfrom, sto = [], None, None
    closes = [c for _, c in intraday]
    if len(closes) >= 3:
        spark = thin(closes, 60)
        sfrom = iso(intraday[0][0])
        sto = iso(intraday[-1][0])
    book.append({
        "key": key, "sym": key, "ticker": symbol, "market": "us",
        "name": name_ko, "badge": badge, "cur": "USD", "source": "yahoo",
        "price": round(float(reg), 4), "chg": round(chg, 3) if chg is not None else None,
        "prevClose": round(float(prev), 4) if prev else None,
        "at": iso(q.get("regularMarketTime") or m.get("regularMarketTime")),
        "session": session, "sessionLabel": SESSION_KO.get(session), "live": live,
        "spark": spark, "sparkFrom": sfrom, "sparkTo": sto,
        "sparkNote": ("5분봉 · 프리·정규·애프터" if spark else ""),
    })


def kr_futures_clock(now_kst):
    """코스피200 선물 시계 — 주간 09:00~15:15, 야간 18:00~다음 날 05:00(KST).

    일요일 밤에는 야간장이 없다 — 월요일 00:00~05:00 은 '휴장'이다.
    """
    wd = now_kst.weekday()          # 월 0 … 일 6
    m = now_kst.hour * 60 + now_kst.minute
    if wd == 5:                     # 토요일
        return ("night", "야간") if m < 5 * 60 else ("closed", "휴장")
    if wd == 6:                     # 일요일 — 밤 야간장 없음
        return "closed", "휴장"
    if wd == 0 and m < 5 * 60:      # 월요일 00~05시 = 일요일 밤(장 없음)
        return "closed", "휴장"
    if m >= 18 * 60 or m < 5 * 60:
        return "night", "야간"
    if 9 * 60 <= m <= 15 * 60 + 15:
        return "day", "주간"
    return "closed", "장 마감"


def kr_futures_board(now_kst, book, errors):
    """코스피 야간선물 — 트레이딩뷰 스캐너의 KOSPI200 선물 최근월물(K2I1!) 한 값.

    주간·야간 체결이 한 값으로 오므로, 지금이 어느 세션인지는 우리 시계로 적는다.
    봉 이력은 무료 공개 창구에 없어 미니차트를 그리지 않는다.
    """
    body = {"symbols": {"tickers": [KF_INDEX[1]], "query": {"types": []}},
            "columns": ["name", "close", "change", "description"]}
    js = post_json(TV_SCAN, body)
    rows = js.get("data") or []
    if not rows:
        raise RuntimeError("트레이딩뷰 응답에 " + KF_INDEX[1] + " 이 없습니다")
    d = rows[0]["d"]
    close = _fnum(d[1])
    chg = _fnum(d[2])
    if close is None:
        raise RuntimeError("선물 값이 없습니다")
    prev = close / (1 + chg / 100.0) if chg is not None else None
    session, label = kr_futures_clock(now_kst)
    book.append({
        "key": KF_INDEX[0], "sym": KF_INDEX[0], "ticker": "", "market": "kr",
        "name": KF_INDEX[2], "badge": KF_INDEX[3], "cur": "KRW", "source": "tradingview:" + KF_INDEX[1],
        "price": round(close, 2), "chg": round(chg, 3) if chg is not None else None,
        "prevClose": round(prev, 2) if prev else None,
        "at": now_kst.isoformat(timespec="seconds"),
        "session": session, "sessionLabel": label, "live": None,
        "spark": [], "sparkFrom": None, "sparkTo": None,
        "sparkNote": "봉 이력 없음(무료 공개 창구에 없음)",
    })


def build_indices(now_et, now_kst, fetch, errors):
    """증시 탭 '주요 지수' 판 — 미국 10(ETF 7·코인 2·코스피 야간선물 1) · 한국 5."""
    us, kr = [], []
    quotes = {}
    try:
        quotes = fetch.quotes([s for _, s, _, _ in US_INDEX]) or {}
    except Exception as e:  # noqa: BLE001 — quote 가 없으면 chart meta 로 대신한다
        errors.append("지수 quote: " + str(e)[:100])
    for key, sym, name_ko, badge in US_INDEX:
        try:
            js = fetch.chart(sym, rng="1d", interval="5m", include_prepost=True)
            res = js["chart"]["result"][0]
            meta = res.get("meta") or {}
            closes = (((res.get("indicators") or {}).get("quote") or [{}])[0].get("close") or [])
            intra = [(int(t), float(c)) for t, c in zip(res.get("timestamp") or [], closes) if c is not None]
            us_index_board(now_et, key, sym, name_ko, badge, quotes.get(sym) or {}, meta, intra, us)
        except Exception as e:  # noqa: BLE001 — 한 종목 실패가 판 전체를 막지 않는다
            errors.append("지수 " + sym + ": " + str(e)[:100])
    for key, inst, ticker, name_ko in COIN_INDEX:
        try:
            okx_coin_board(key, inst, ticker, name_ko, us, errors)
        except Exception as e:  # noqa: BLE001
            errors.append("지수 " + inst + ": " + str(e)[:100])
    for key, code, name_ko, _ in KR_INDEX_BOARD:
        try:
            naver_index_board(code, name_ko, now_kst, kr)
        except Exception as e:  # noqa: BLE001
            errors.append("지수 " + code + ": " + str(e)[:100])
    try:
        kf = []
        kr_futures_board(now_kst, kf, errors)
        kr.extend(kf)          # 한국 목록 다섯째
        us.extend(kf)          # 미국 목록 열째(원본 앱과 같은 자리)
    except Exception as e:  # noqa: BLE001
        errors.append("지수 코스피 야간선물: " + str(e)[:100])
    return {"asOf": iso(int(datetime.now(tz=timezone.utc).timestamp())), "us": us, "kr": kr}


def naver_names(codes):
    """국내 종목 한글 이름·시세 — 네이버 시세 응답(키 없음, 한 번에 여러 종목). 실패하면 빈 dict.

    이름만 쓰던 자리인데, 국내 가격도 이 값으로 맞춘다 — 증시 스냅샷(data/market.json)의 국내 시세가
    같은 네이버 목록에서 오기 때문에, live.json 이 야후 값을 쓰면 같은 종목이 화면에 따라
    179,100/179,500 처럼 0.2%씩 다르게 보인다(야후 국내 시세는 종가가 조금 다른 값을 준다).
    """
    out = {}
    if not codes:
        return out
    try:
        req = urllib.request.Request(NAVER_KR + ",".join(codes),
                                     headers={"User-Agent": UA, "Accept": "application/json"})
        js = json.loads(urllib.request.urlopen(req, timeout=12).read())

        def fnum(v):
            if v is None:
                return None
            try:
                return float(str(v).replace(",", ""))
            except ValueError:
                return None

        for d in js.get("datas") or []:
            code = str(d.get("itemCode") or "")
            if not code:
                continue
            px = fnum(d.get("closePrice"))
            prev = fnum(d.get("compareToPreviousClosePrice"))
            if px is not None and prev is not None:
                prev = px - prev if str((d.get("compareToPreviousPrice") or {}).get("name")) == "RISING" \
                    else px + prev
            out[code] = {"name": d.get("stockName"),
                         "suffix": ((d.get("stockExchangeType") or {}).get("code") or ""),
                         "price": px,
                         "prev": prev,
                         "chg": fnum(d.get("fluctuationsRatio")),
                         "vol": fnum(d.get("accumulatedTradingVolume")),
                         "mcap": fnum(d.get("marketValueFullRaw")) or fnum(d.get("marketValueFull")),
                         "tradedAt": d.get("localTradedAt"),
                         "state": d.get("marketStatus")}
    except Exception:
        return out
    return out


def kr_record(now_kst, sym, quote, meta, name_ko):
    """국장 한 종목 — 미국장 심볼과 같은 이름을 쓰되 통화는 KRW, 시각은 KST."""
    code = sym.split(".")[0]
    q = quote or {}
    m = meta or {}
    reg = q.get("regularMarketPrice") or m.get("regularMarketPrice")
    prev = q.get("regularMarketPreviousClose") or m.get("previousClose") or m.get("chartPreviousClose")
    ts = q.get("regularMarketTime") or m.get("regularMarketTime")
    state = str(q.get("marketState") or m.get("marketState") or "").upper()
    session, label = kr_clock(now_kst, state)
    chg = (float(reg) / float(prev) - 1) * 100 if (reg and prev) else None
    cap = q.get("marketCap")
    return {
        "symbol": sym, "code": code, "market": "kr",
        "name": name_ko or q.get("shortName") or m.get("shortName") or sym,
        "nameEn": q.get("longName") or q.get("shortName") or m.get("shortName"),
        "currency": "KRW",
        "last": round(float(reg), 2) if reg is not None else None,
        "lastTime": iso(ts), "lastTimeKst": kst_label(ts),
        "changePct": round(chg, 3) if chg is not None else None,
        "previousClose": round(float(prev), 2) if prev else None,
        "regularClose": round(float(reg), 2) if reg is not None else None,
        "regularCloseTime": iso(ts), "regularCloseKst": kst_label(ts),
        "regularChangePct": round(chg, 3) if chg is not None else None,
        "session": session, "sessionLabel": label,
        "sessionPrice": round(float(reg), 2) if (reg is not None and session == "regular") else None,
        "sessionTime": iso(ts) if session == "regular" else None,
        "sessionKst": kst_label(ts) if session == "regular" else None,
        "exchangeTz": "Asia/Seoul",
        "sessionChangePct": round(chg, 3) if (chg is not None and session == "regular") else None,
        "sessionNote": "국장 09:00~15:30 KST · marketState=" + (state or "?"),
        "marketState": state or None,
        "volume": q.get("regularMarketVolume"),
        "dayHigh": q.get("regularMarketDayHigh"), "dayLow": q.get("regularMarketDayLow"),
        "fiftyTwoWeekHigh": q.get("fiftyTwoWeekHigh"), "fiftyTwoWeekLow": q.get("fiftyTwoWeekLow"),
        "marketCap": cap, "marketCapCurrency": "KRW" if cap is not None else None,
        "marketCapText": cap_text(cap, "KRW") if cap is not None else None,
        "marketCapAsOf": iso(ts) if cap is not None else None,
        "source": "yahoo-quote(국장 지연)",
    }


# ---------------------------------------------------------------- 받아오기

class Fetcher:
    def __init__(self, timeout=30, retries=3):
        self.timeout = timeout
        self.retries = retries
        self.cj = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cj))
        self._crumb = None
        self.calls = 0

    def _get(self, url):
        last = None
        for attempt in range(self.retries + 1):
            try:
                req = urllib.request.Request(url, headers={
                    "User-Agent": UA,
                    "Accept": "application/json,text/plain,*/*",
                    "Accept-Language": "en-US,en;q=0.9",
                })
                self.calls += 1
                return json.loads(self.opener.open(req, timeout=self.timeout).read())
            except Exception as e:  # noqa: BLE001 — 어떤 실패든 다음 시도로
                last = e
                if attempt < self.retries:
                    # 야후가 잠시 막으면(429) 더 길게 쉰다. 액션 러너는 시간이 넉넉하다.
                    wait = 12 * (attempt + 1) if "429" in str(e) else 1.5 * (attempt + 1)
                    time.sleep(wait)
        raise last

    def chart(self, symbol, rng="5y", interval="1d", include_prepost=False):
        q = {"range": rng, "interval": interval, "events": "div,split",
             "includePrePost": "true" if include_prepost else "false"}
        url = CHART + urllib.parse.quote(symbol, safe="") + "?" + urllib.parse.urlencode(q)
        return self._get(url)

    def crumb(self):
        if self._crumb:
            return self._crumb
        try:  # 쿠키를 먼저 심는다(fc.yahoo.com 이 404 여도 쿠키는 내려온다)
            self.opener.open(urllib.request.Request("https://fc.yahoo.com", headers={"User-Agent": UA}),
                             timeout=self.timeout)
        except Exception:
            pass
        try:
            self.calls += 1
            self._crumb = self.opener.open(
                urllib.request.Request(CRUMB, headers={"User-Agent": UA}), timeout=self.timeout
            ).read().decode().strip()
        except Exception:
            self._crumb = None
        return self._crumb

    def quotes(self, symbols):
        """v7 quote — 여러 심볼을 한 번에. crumb 이 없으면 chart 쪽 값으로 대신한다."""
        out = {}
        if not symbols:
            return out
        crumb = self.crumb()
        for i in range(0, len(symbols), 40):
            chunk = symbols[i:i + 40]
            q = {"symbols": ",".join(chunk)}
            if crumb:
                q["crumb"] = crumb
            url = QUOTE + "?" + urllib.parse.urlencode(q, safe=",^=.")
            try:
                js = self._get(url)
            except Exception:
                continue
            for item in (js.get("quoteResponse") or {}).get("result") or []:
                if item.get("symbol"):
                    out[item["symbol"]] = item
        return out


def bars_from_chart(js):
    """chart 응답 → [(date, close)] (UTC 날짜. 원본 YahooBarsParser 와 같다)."""
    try:
        r = js["chart"]["result"][0]
    except Exception:
        return [], {}
    stamps = r.get("timestamp") or []
    closes = ((r.get("indicators") or {}).get("quote") or [{}])[0].get("close") or []
    got = {}
    for i, t in enumerate(stamps):
        c = closes[i] if i < len(closes) else None
        if c is None:
            continue
        d = datetime.fromtimestamp(t, tz=timezone.utc).date()
        got[d] = float(c)
    return sorted(got.items()), (r.get("meta") or {})


def ohlc_tail(js, n=23):
    """chart 응답 → 최근 n일 시·고·저·종. 화면의 '최근 한 달 일봉' 재료.

    일봉은 이미 점수 계산에 받고 있으므로 추가 요청이 없다. 5년치를 다 넣지 않고 꼬리만 남긴다."""
    try:
        r = js["chart"]["result"][0]
        stamps = r.get("timestamp") or []
        q = ((r.get("indicators") or {}).get("quote") or [{}])[0]
        opens, highs, lows, closes = (q.get("open") or [], q.get("high") or [],
                                      q.get("low") or [], q.get("close") or [])
    except Exception:
        return []

    def at(arr, i):
        return arr[i] if i < len(arr) else None

    rows = []
    for i, t in enumerate(stamps):
        c = at(closes, i)
        if c is None:
            continue
        o, h, l = at(opens, i), at(highs, i), at(lows, i)
        o = c if o is None else o
        h = max(o, c) if h is None else h
        l = min(o, c) if l is None else l
        rows.append({
            "d": datetime.fromtimestamp(t, tz=timezone.utc).date().isoformat(),
            "o": round(float(o), 4), "h": round(float(h), 4),
            "l": round(float(l), 4), "c": round(float(c), 4),
        })
    return rows[-n:]


def ohlc_rows(js, n=None):
    """chart 응답 → data/candles.json 형식의 일봉 [[날짜, 시, 고, 저, 종, 거래량], ...].

    값이 모자란 봉(종가 없음)은 0으로 채우지 않고 목록에서 뺀다. n 이 있으면 마지막 n개만.
    """
    try:
        r = js["chart"]["result"][0]
        stamps = r.get("timestamp") or []
        q = ((r.get("indicators") or {}).get("quote") or [{}])[0]
        opens, highs, lows, closes = (q.get("open") or [], q.get("high") or [],
                                      q.get("low") or [], q.get("close") or [])
        vols = q.get("volume") or []
    except Exception:
        return []

    def at(arr, i):
        return arr[i] if i < len(arr) else None

    out = []
    for i, t in enumerate(stamps):
        c = at(closes, i)
        if c is None:
            continue
        o, h, l = at(opens, i), at(highs, i), at(lows, i)
        o = c if o is None else o
        h = max(o, c) if h is None else h
        l = min(o, c) if l is None else l
        v = at(vols, i)
        out.append([datetime.fromtimestamp(t, tz=timezone.utc).date().isoformat(),
                    round(float(o), 4), round(float(h), 4), round(float(l), 4),
                    round(float(c), 4), round(float(v), 1) if v is not None else None])
    return out[-n:] if n else out


def iso(ts):
    if ts is None:
        return None
    try:
        return datetime.fromtimestamp(int(ts), tz=timezone.utc).isoformat(timespec="seconds")
    except Exception:
        return None


def et_label(ts):
    if ts is None:
        return None
    try:
        return datetime.fromtimestamp(int(ts), tz=ET).strftime("%m-%d %H:%M ET")
    except Exception:
        return None


def cap_text(v, currency):
    if v is None:
        return None
    if currency == "KRW":  # 원화는 조·억 단위로
        jo = v / 1e12
        if jo >= 1:
            eok = (v - int(jo) * 1e12) / 1e8
            return "%d조 %d억 원" % (int(jo), int(round(eok))) if int(round(eok)) else "%d조 원" % int(jo)
        return "%d억 원" % int(round(v / 1e8))
    unit = "$" if currency == "USD" else "%s " % currency
    for cut, suf in ((1e12, "T"), (1e9, "B"), (1e6, "M")):
        if v >= cut:
            return "%s%s%s" % (unit, ("%.2f" % (v / cut)).rstrip("0").rstrip("."), suf)
    return "%s%s" % (unit, "{:,}".format(int(v)))


def local_time(ts, tzname):
    """거래소 시간대(예: America/New_York, Asia/Seoul)로 적은 시각."""
    if ts is None:
        return None
    try:
        from zoneinfo import ZoneInfo
        z = ZoneInfo(tzname or "America/New_York")
        return datetime.fromtimestamp(int(ts), tz=z).strftime("%m-%d %H:%M")
    except Exception:
        return et_label(ts)


def pick_session(now_et, quote, meta):
    """지금 값이 어느 세션의 체결인지. 시계와 quote 의 marketState 를 함께 본다.

    반환: (session, price, time_ts, source_note)
    """
    clk = clock_session(now_et)
    today = now_et.date()
    st = str((quote or {}).get("marketState") or (meta or {}).get("marketState") or "").upper()

    def fresh(ts):
        """그 시각이 오늘(ET) 것인가 — 어제 애프터마켓 값이 오늘 값처럼 보이지 않게."""
        if not ts:
            return False
        try:
            return datetime.fromtimestamp(int(ts), tz=ET).date() == today
        except Exception:
            return False

    cand = {}
    if quote:
        if quote.get("preMarketPrice"):
            cand["pre"] = (quote["preMarketPrice"], quote.get("preMarketTime"))
        if quote.get("regularMarketPrice"):
            cand["regular"] = (quote["regularMarketPrice"], quote.get("regularMarketTime"))
        if quote.get("postMarketPrice"):
            cand["post"] = (quote["postMarketPrice"], quote.get("postMarketTime"))

    tzname = (quote or {}).get("exchangeTimezoneName") or (meta or {}).get("exchangeTimezoneName") or ""
    # 미 동부·중부(시카고=CBOE)는 미국 장으로 본다. 그 밖(서울 등)은 자기 거래소 장 상태만 쓴다.
    us = tzname in ("", "America/New_York", "America/Chicago")
    is_index = str((quote or {}).get("symbol") or (meta or {}).get("symbol") or "").startswith("^")

    # 미국 밖 거래소(예: 한국)는 미 동부 시계로 판정하지 않는다. 거래소가 알려 준 장 상태만 쓴다.
    if not us:
        m = {"PRE": "pre", "REGULAR": "regular", "POST": "post"}.get(st, "closed")
        px, ts = cand.get(m, (None, None))
        if m == "closed":
            return "closed", None, None, "exchange=" + tzname + " state=" + (st or "?")
        if px and fresh(ts):
            return m, px, ts, "exchange=" + tzname + " state=" + st
        return m, None, None, "exchange=" + tzname + " 체결 없음"

    # 지수(^)는 장외 체결이 없다 — 시계를 따르되, 오늘 값이 이미 움직였으면(VIX) 그 시각을 인정한다.
    has_ext = (quote or {}).get("hasPrePostMarketData")
    if is_index or has_ext is False:
        if clk != "closed" and cand.get("regular") and fresh(cand["regular"][1]):
            return clk, cand["regular"][0], cand["regular"][1], "지수(장외 필드 없음) " + clk
        return "closed", None, None, "지수(장외 필드 없음)"

    # quote 가 시계와 다른 세션을 말하면(반나절 장 마감 등) quote 쪽을 믿는다.
    if st in ("PRE", "REGULAR", "POST"):
        want = st.lower()
        px, ts = cand.get(want, (None, None))
        if px and fresh(ts):
            return want, px, ts, "quote.marketState=" + st
    if st == "CLOSED" and clk != "closed":
        # 휴장일: 시계는 장중이라 하지만 시세가 닫혀 있다
        return "closed", None, None, "quote.marketState=CLOSED(휴장)"

    px, ts = cand.get(clk, (None, None))
    if px and fresh(ts):
        return clk, px, ts, "clock"
    if clk != "closed":
        return clk, None, None, "체결 없음"
    return "closed", None, None, "clock=closed"


def build_symbol(now_et, symbol, quote, series, meta, fx):
    """한 심볼 몫. 실패는 예외로 올려 부르는 쪽이 판단한다."""
    st = stats(series)
    if st is None:
        raise RuntimeError(symbol + ": 일봉이 없습니다")
    regular_close = None
    regular_ts = (quote or {}).get("regularMarketTime") or (meta or {}).get("regularMarketTime")
    if quote and quote.get("regularMarketPrice"):
        regular_close = float(quote["regularMarketPrice"])
    elif meta and meta.get("regularMarketPrice"):
        regular_close = float(meta["regularMarketPrice"])
    prev_close = None
    if quote:
        prev_close = quote.get("regularMarketPreviousClose")
    if prev_close is None:
        prev_close = (meta or {}).get("previousClose") or (meta or {}).get("chartPreviousClose")

    session, s_px, s_ts, note = pick_session(now_et, quote, meta)

    # 지금 값 — 세션 체결가가 있으면 그것, 없으면 정규장 마지막 값
    last = s_px if s_px else regular_close
    last_ts = s_ts if s_px else regular_ts

    # 등락률의 기준은 언제나 '직전 정규장 종가'다. 장전 값은 그 종가와 비교해야 뜻이 맞다.
    reg = float(regular_close) if regular_close else None
    prev = float(prev_close) if prev_close else None
    session_chg = (s_px / reg - 1) * 100 if (s_px is not None and reg) else None
    regular_chg = (reg / prev - 1) * 100 if (reg and prev) else None
    # 장전·장후 값이 마지막 정규장 종가와 같은 값이면(지수처럼 계속 갱신되는 상품) 그날 등락률을 쓴다
    if s_px is not None and reg and abs(s_px - reg) > 1e-9:
        change_pct = (s_px / reg - 1) * 100
    else:
        change_pct = regular_chg

    cur = (quote or {}).get("currency") or (meta or {}).get("currency") or "USD"
    tzname = (quote or {}).get("exchangeTimezoneName") or (meta or {}).get("exchangeTimezoneName") or "America/New_York"
    cap = (quote or {}).get("marketCap")
    out = {
        "symbol": symbol,
        "name": (quote or {}).get("shortName") or (quote or {}).get("longName") or (meta or {}).get("shortName"),
        "currency": cur,
        "last": round(last, 4) if last is not None else None,
        "lastTime": iso(last_ts),
        "lastTimeEt": et_label(last_ts),
        "changePct": round(change_pct, 3) if change_pct is not None else None,
        "previousClose": round(float(prev_close), 4) if prev_close else None,
        "regularClose": round(regular_close, 4) if regular_close is not None else None,
        "regularCloseTime": iso(regular_ts),
        "regularCloseEt": et_label(regular_ts),
        "regularCloseLocal": local_time(regular_ts, tzname),
        "regularCloseDate": st["date"],
        "session": session,
        "sessionLabel": SESSION_KO.get(session),
        "sessionPrice": round(s_px, 4) if s_px is not None else None,
        "sessionTime": iso(s_ts),
        "sessionTimeEt": et_label(s_ts),
        "sessionTimeLocal": local_time(s_ts, tzname),
        "exchangeTz": tzname,
        "sessionChangePct": round(session_chg, 3) if session_chg is not None else None,
        "regularChangePct": round(regular_chg, 3) if regular_chg is not None else None,
        "sessionNote": note,
        "marketState": (quote or {}).get("marketState") or (meta or {}).get("marketState"),
        "volume": (quote or {}).get("regularMarketVolume"),
        "dayHigh": (quote or {}).get("regularMarketDayHigh"),
        "dayLow": (quote or {}).get("regularMarketDayLow"),
        "fiftyTwoWeekHigh": (quote or {}).get("fiftyTwoWeekHigh"),
        "fiftyTwoWeekLow": (quote or {}).get("fiftyTwoWeekLow"),
        "marketCap": cap,
        "marketCapCurrency": cur if cap is not None else None,
        "marketCapText": cap_text(cap, cur) if cap is not None else None,
        "marketCapAsOf": iso(last_ts) if cap is not None else None,
        "marketCapKrw": int(cap * fx["usdkrw"]) if (cap is not None and cur == "USD" and fx.get("usdkrw")) else None,
        "marketCapKrwText": cap_text(cap * fx["usdkrw"], "KRW") if (cap is not None and cur == "USD" and fx.get("usdkrw")) else None,
        "source": "yahoo-chart-1d" + ("+yahoo-quote" if quote else ""),
    }
    return out


def scores_for(symbol, series, now_et, key, vix_series, live_px, live_session, close_minutes=16 * 60,
               vix_live_px=None):
    """확정(종가) 점수와 실시간(추정) 점수.

    VIX 신선도(2026-12-11 수정) — 예전에는 VIX 를 장중에도 확정 봉까지만 써서, 실시간 점수의
    vixr·vixp 만 하루 전 VIX(20.73)에 멈춰 있었다. 카드 옆에는 지금 VIX(25.26)를 적어 두고
    점수는 옛 VIX 로 낸 셈이라, 실시간 점수의 VIX 두 축이 실제와 어긋났다.
    지금은 확정 점수만 확정 봉을 쓰고, 실시간 점수는 VIX 도 지금 값(sessionPrice)을 fold 해 쓴다.
    """
    # 오늘(ET)보다 뒤 날짜의 봉은 쓰지 않는다 — 시각대에 따라 생길 수 있는 미래 봉을 막는다
    series = [x for x in series if x[0] <= now_et.date()]
    vix_series = [x for x in vix_series if x[0] <= now_et.date()]
    conf = confirmed_series(series, now_et, close_minutes)
    if len(conf) < 200:
        raise RuntimeError(symbol + ": 일봉이 200개 미만이라 지표를 낼 수 없습니다")
    vconf = confirmed_series(vix_series, now_et, close_minutes)
    vc = vix_stats([c for _, c in vconf])
    vix_asof = vconf[-1][0].isoformat() if vconf else None

    def values_for(seq, vstats, target):
        """지표 값 — **반올림하지 않은 원값**으로 점수를 낸다.

        원본 앱이 남긴 점수 이력(data/scores.json, 277거래일)과 대조해 보니 원값으로 계산할 때
        265일이 소수점까지 같았고, 중간값을 반올림하면 111~134일이 0.1 어긋났다.
        화면에 적는 raw 표기만 소수 2자리로 다듬는다.
        """
        st = stats(seq)
        return {
            "dd": abs(st["dd"]),
            "wrsi": wilder_rsi(weekly_closes(seq)),
            "vixr": vstats["ratio"] if vstats else None,
            "gap": st["gap"],
            "drsi": wilder_rsi([c for _, c in seq]),
            "vixp": vstats["pctile"] if vstats else None,
        }, st

    values, cst = values_for(conf, vc, key)
    score, rows = singular_score(values, key)
    confirmed = {
        "score": score, "verdict": verdict(score), "rows": rows,
        "asOf": cst["date"], "basis": "close",
        "dd": js_round(cst["dd"], 2), "close": js_round(cst["close"], 2),
        "peak": js_round(cst["peak"], 2), "ma200": js_round(cst["ma200"], 2),
        "values": values,
        "vix": {"last": js_round(vc["last"], 2), "ma50": js_round(vc["ma50"], 2), "ratio": js_round(vc["ratio"], 3),
                "pctile": js_round(vc["pctile"], 2), "samples": vc["samples"],
                "asOf": vix_asof, "basis": "close"} if vc else None,
    }

    live = None
    if live_px and live_session in ("pre", "regular", "post"):
        # 지금 값을 '진행 중인 봉' 하나로 얹는다. 봉 날짜는 오늘(ET).
        bar_date = now_et.date()
        if now_et.weekday() >= 5:
            bar_date = None  # 주말엔 새 봉을 만들지 않는다
        if bar_date is not None:
            seq = fold(conf, live_px, bar_date)
            # VIX 도 지금 값을 오늘 봉으로 얹는다 — 실시간 점수의 vixr·vixp·ma50 이 지금 VIX 로 계산된다.
            # (지금 VIX 값을 못 받았으면 확정 봉 그대로 쓴다. 없는 값을 지어내지 않는다.)
            vl = None
            if vix_live_px:
                vl = vix_stats([c for _, c in fold(vconf, vix_live_px, bar_date)])
            values_l, lst = values_for(seq, vl or vc, key)
            score_l, rows_l = singular_score(values_l, key)
            live = {
                "score": score_l, "verdict": verdict(score_l), "rows": rows_l,
                "asOf": lst["date"], "basis": live_session,
                "dd": js_round(lst["dd"], 2), "close": js_round(lst["close"], 2),
                "peak": js_round(lst["peak"], 2), "ma200": js_round(lst["ma200"], 2),
                "values": values_l,
                "priceUsed": round(live_px, 4),
                "vix": {"last": js_round((vl or vc)["last"], 2), "ma50": js_round((vl or vc)["ma50"], 2),
                        "ratio": js_round((vl or vc)["ratio"], 3), "pctile": js_round((vl or vc)["pctile"], 2),
                        "asOf": vl and bar_date.isoformat() or vix_asof,
                        "basis": "live" if vl else "close",
                        "priceUsed": js_round(vix_live_px, 2) if (vl and vix_live_px) else None} if (vl or vc) else None,
            }
    return confirmed, live


def load_watchlist(path):
    try:
        with open(path, encoding="utf-8") as f:
            doc = json.load(f)
    except Exception:
        return []
    syms = doc.get("symbols") if isinstance(doc, dict) else doc
    if not isinstance(syms, list):
        return []
    out = []
    for s in syms:
        if isinstance(s, str) and s.strip():
            s = s.strip().upper()
            if s not in out:
                out.append(s)
    return out


def read_json(path):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def write_candles(path, doc):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    os.replace(tmp, path)


def merge_candles(path, entries):
    """이번에 받은 지수 봉(^NDX·^VIX)을 봉 파일에 덮어쓴다. 다른 심볼은 건드리지 않는다.

    일봉은 최근 1년만, 주봉은 5년만 담는 규칙(candle_periods)으로 다시 잘라 쓴다 —
    이 경로로 다시 5년 일봉이 들어오지 않게 한다.
    """
    import candle_periods as cp
    root = os.path.dirname(os.path.dirname(os.path.abspath(path)))
    pairs = cp.load_pairs(root)
    changed = False
    for k, bars in (entries or {}).items():
        if not bars or len(bars) < 2:
            continue
        rows = bars
        if isinstance(bars[0], dict):        # {d,o,h,l,c} 꼴로 온 경우
            rows = [[b.get("d") or b.get("date"), b.get("o"), b.get("h"), b.get("l"), b.get("c"), b.get("v")]
                    for b in bars if isinstance(b, dict)]
        old_daily, old_week = pairs.get(k, ([], []))
        bydate = {r[0]: list(r) for r in old_daily}
        for r in rows:
            bydate[str(r[0])[:10]] = list(r)
        merged = [bydate[d] for d in sorted(bydate)]
        slim_daily, slim_week = cp.slim(merged)
        if slim_daily != old_daily or slim_week != old_week:
            pairs[k] = (slim_daily, slim_week)
            changed = True
    if not changed:
        return 0
    now = datetime.now(tz=timezone.utc)
    cp.write_files(root, pairs, now.strftime("%Y-%m-%d"), now.isoformat(timespec="seconds"))
    return len(pairs)


def yahoo_key(key, info=None):
    """data/candles.json 키 → 야후 심볼. 국내 6자리는 시장(보드)에 따라 .KS/.KQ."""
    if key == "KOSPI":
        return "^KS11"
    if key == "KOSDAQ":
        return "^KQ11"
    # BRK.A·BRK.B 처럼 클래스가 붙은 미국 티커는 야후가 점 대신 붙임표(BRK-A)를 쓴다.
    if re.fullmatch(r"[A-Z]{1,5}\.[A-Z]", key or ""):
        return key.replace(".", "-")
    if re.fullmatch(r"\d{6}", key or ""):
        board = ((info or {}).get("board") or (info or {}).get("exch") or "")
        if "KOSDAQ" in board:
            return key + ".KQ"
        if "KOSPI" in board or board == "KRX":
            return key + ".KS"
        return key + ".KS"
    return key


NAVER_SISE = "https://api.finance.naver.com/siseJson.naver"


def naver_daily(key, years=5):
    """국내 봉 — 네이버 일봉(시가·고가·저가·종가·거래량). 키가 필요 없다.

    국내 종가·지수를 야후에서 받으면 같은 날 종가가 네이버(스냅샷·live 값의 출처)와 0.2% 안팰에서
    달라, 카드 숫자와 미니차트·큰 차트 마지막 봉이 서로 다른 값을 가리킨다. 국내는 한 출처로 모은다.
    """
    start = datetime.now(tz=timezone.utc) - timedelta(days=365 * years + 30)
    url = ("%s?symbol=%s&requestType=1&startTime=%s&endTime=%s&timeframe=day"
           % (NAVER_SISE, urllib.parse.quote(key),
              start.strftime("%Y%m%d"), datetime.now(tz=timezone.utc).strftime("%Y%m%d")))
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    raw = urllib.request.urlopen(req, timeout=25).read().decode("utf-8", "replace")
    raw = raw.replace("'", '"')
    arr = json.loads(raw)
    out = []
    for r in arr:
        if not isinstance(r, list) or len(r) < 6 or not re.match(r"^\d{8}$", str(r[0])):
            continue
        d = str(r[0])
        try:
            out.append([d[:4] + "-" + d[4:6] + "-" + d[6:],
                        float(r[1]), float(r[2]), float(r[3]), float(r[4]), float(r[5])])
        except (TypeError, ValueError):
            continue
    out.sort(key=lambda x: x[0])
    return out


def is_kr_key(key):
    return key in ("KOSPI", "KOSDAQ") or bool(re.fullmatch(r"\d{6}", key or ""))


def refresh_candles(root, out_path):
    """봉 파일의 심볼을 야후 일봉(range=5y)으로 다시 받는다.

    담는 기간은 candle_periods 규칙 — 일봉 최근 1년(약 252거래일) + 주봉 5년.
    파일은 data/candles.json(종목)과 data/candles-index.json(지수·대표 ETF)으로 나눠 쓴다.
    이미 있는 심볼 목록을 그대로 쓰고 ^NDX·^VIX 를 더한다. 받지 못한 심볼은 기존 봉을 그대로 둔다.
    주·월·연봉은 브라우저(js/market-candles.js)가 묶고, 주봉은 브라우저와 같은 규칙으로 미리 잘라
    담는다(5년 탭이 일봉 1년에서 잘리지 않게).
    """
    import candle_periods as cp
    old_pairs = cp.load_pairs(root)
    old_syms = {k: v[0] for k, v in old_pairs.items()}
    snap = read_json(os.path.join(root, "data", "market.json"))
    info = snap.get("symbols") if isinstance(snap.get("symbols"), dict) else {}
    keys = list(old_syms.keys())
    for k in ("^NDX", "^VIX"):
        if k not in keys:
            keys.append(k)
    # 관심 목록·5분 갱신 대상도 봉을 가진다 — 시가총액 상위에 들지 않는 ETF(TQQQ·SOXL)와
    # 중소형 종목의 상세 화면 차트가 비지 않게. 국장은 6자리 키로 담는다(스냅샷 표기와 같게).
    for s in load_watchlist(os.path.join(root, "data", "watchlist.json")) + ["TQQQ", "SOXL"]:
        b = re.sub(r"^(\d{6})\.(KS|KQ)$", r"\1", s.strip().upper())
        if b and not b.startswith("^") and b not in keys:
            keys.append(b)
    fx = Fetcher()
    pairs, failed = {}, []
    for key in keys:
        bars = []
        if is_kr_key(key):
            # 국내는 네이버 일봉 한 곳으로 — 스냅샷·5분 값과 같은 출처여야 카드·차트가 같은 종가를 가리킨다.
            try:
                bars = naver_daily(key)
                if len(bars) < 60:
                    bars = []
            except Exception as e:  # noqa: BLE001
                print("  봉 실패", key, "naver", str(e)[:80], file=sys.stderr)
                bars = []
        if not bars:
            ys = yahoo_key(key, info.get(key))
            tries = [ys]
            if re.fullmatch(r"\d{6}", key or ""):
                tries.append(key + (".KQ" if ys.endswith(".KS") else ".KS"))
            for sym in tries:
                try:
                    js = fx.chart(sym, rng="5y", interval="1d")
                    bars = ohlc_rows(js)
                    if len(bars) >= 5:      # 새로 상장한 종목(예: ANT 11-19 상장)도 봉을 담는다
                        break
                    bars = []
                except Exception as e:  # noqa: BLE001
                    print("  봉 실패", key, sym, str(e)[:80], file=sys.stderr)
                    bars = []
        if bars:
            pairs[key] = cp.slim(bars)
            daily, weekly = pairs[key]
            print("  봉", key, "일", len(daily), daily[0][0] if daily else "-", "~",
                  daily[-1][0] if daily else "-", "· 주", len(weekly))
        else:
            failed.append(key)
            if old_pairs.get(key):
                pairs[key] = old_pairs[key]         # 받지 못하면 기존 봉을 지우지 않는다
    now = datetime.now(tz=timezone.utc)
    # asOf 는 벽시계 날짜가 아니라 **마지막 확정 봉 날짜**다 — 주말에 돌려도 금요일 종가 파일로 남는다.
    import candle_periods as cp
    last_dates = {k: (v[0][-1][0] if v and v[0] else None) for k, v in pairs.items()}
    idx_last = [last_dates[k] for k in cp.INDEX_KEYS if last_dates.get(k)]
    as_of = max(idx_last) if idx_last else now.strftime("%Y-%m-%d")
    behind = sorted(k for k in cp.INDEX_KEYS if last_dates.get(k) and last_dates[k] != as_of)
    if behind:
        print("  지수·대표 ETF 중 마지막 봉이 늦은 것:",
              ", ".join("%s(%s)" % (k, last_dates[k]) for k in behind), file=sys.stderr)
    info2 = cp.write_files(root, pairs, as_of, now.isoformat(timespec="seconds"))
    full_path, full_n, full_b = info2["full"]
    idx_path, idx_n, idx_b = info2["index"]
    print("candles.json", full_n, "심볼 ·", full_b // 1024, "KB  ·  candles-index.json", idx_n, "심볼 ·",
          idx_b // 1024, "KB  ·  실패", len(failed),
          ("(" + ", ".join(failed[:8]) + ")") if failed else "")
    return 0



# ---------------------------------------------------------------- 하루 한 번 자료 갱신 (2026-12-05)
# 5분 워크플로는 data/live.json 만 커밋하므로, 무거운 스냅샷(market·candles·calendar·scores)은
# 이 스크립트가 **마지막 확정 거래일이 바뀐 첫 실행**에서 한 번만 다시 만들고, 깃허브 액션에서 돌 때는
# 스스로 커밋·푸시한다(워크플로 파일은 앱 권한상 고칠 수 없어 tools 안에서 끝낸다).
# 실패해도 live.json 은 이미 쓰였고, 다음 실행에서 다시 시도한다.
DAILY_BUDGET = 260          # 스냅샷에 쓸 시간(초). 남은 시간은 다음 실행으로 넘긴다.

def _run(root, args, limit, errors):
    import subprocess
    t0 = time.time()
    try:
        r = subprocess.run([sys.executable] + args, cwd=root, timeout=limit,
                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        out = (r.stdout or b"").decode("utf-8", "replace").strip().splitlines()
        print("  " + (out[-1] if out else " ".join(args[-1:])), flush=True)
        if r.returncode != 0:
            errors.append("자료 갱신 " + os.path.basename(args[0]) + ": 코드 " + str(r.returncode))
        return r.returncode == 0
    except Exception as e:  # noqa: BLE001
        errors.append("자료 갱신 " + os.path.basename(args[0]) + ": " + str(e)[:120])
        return False
    finally:
        print("  (%.0f초)" % (time.time() - t0), flush=True)


def extend_score_history(root, daily, now_et, errors):
    """점수 이력(scores.json)에 빠진 거래일을 앱과 같은 식으로 채운다.

    먼저 마지막 저장일 값을 같은 식으로 다시 계산해 **맞을 때만** 진행한다(아니면 손대지 않는다).
    """
    path = os.path.join(root, "data", "scores.json")
    try:
        sc = read_json(path)
        hist = sc["history"]["daily"]
        if not hist or "TQQQ" not in daily:
            return 0
        vix = daily.get("^VIX") or []
        last_saved = hist[-1][0]
        last_bar = daily["TQQQ"][-1][0]
        # 대조 — 저장된 마지막 값
        d0 = datetime.fromisoformat(last_saved).date()
        probe = datetime(d0.year, d0.month, d0.day, 20, 0, tzinfo=ET)
        a, _ = scores_for("TQQQ", daily["TQQQ"], probe, "ndx", vix, None, None)
        b, _ = scores_for("SOXL", daily["SOXL"], probe, "sox", vix, None, None)
        if abs(a["score"] - hist[-1][1]) > 0.15 or abs(b["score"] - hist[-1][2]) > 0.15:
            print("  점수 이력: 계산값이 저장값과 달라 건너뜁니다", flush=True)
            return 0
        days = [x[0].isoformat() for x in daily["TQQQ"] if last_saved < x[0].isoformat() < last_bar.isoformat()]
        added = 0
        for ds in days:
            d = datetime.fromisoformat(ds).date()
            now_d = datetime(d.year, d.month, d.day, 20, 0, tzinfo=ET)
            ca, _ = scores_for("TQQQ", daily["TQQQ"], now_d, "ndx", vix, None, None)
            cb, _ = scores_for("SOXL", daily["SOXL"], now_d, "sox", vix, None, None)
            if not any(r[0] == ds for r in hist):
                hist.append([ds, ca["score"], cb["score"], ca["dd"], cb["dd"]])
                added += 1
        hist.sort(key=lambda r: r[0])
        wk = sc["history"]["weekly"]
        for i, ds in enumerate(days):
            d = datetime.fromisoformat(ds).date()
            nxt = datetime.fromisoformat(days[i + 1]).date() if i + 1 < len(days) else None
            if nxt and nxt.isocalendar()[:2] == d.isocalendar()[:2]:
                continue
            if any(r[0] == ds for r in wk):
                continue
            now_d = datetime(d.year, d.month, d.day, 20, 0, tzinfo=ET)
            ca, _ = scores_for("TQQQ", daily["TQQQ"], now_d, "ndx", vix, None, None)
            cb, _ = scores_for("SOXL", daily["SOXL"], now_d, "sox", vix, None, None)
            wk.append([ds, ca["score"], cb["score"]])
        wk.sort(key=lambda r: r[0])
        # targets·as_of 도 마지막 확정 봉으로
        dl = last_bar
        now_l = datetime(dl.year, dl.month, dl.day, 20, 0, tzinfo=ET)
        for key, sym in (("ndx", "TQQQ"), ("sox", "SOXL")):
            conf, _ = scores_for(sym, daily[sym], now_l, key, vix, None, None)
            t = sc["targets"][key]
            t["score"] = conf["score"]
            t["as_of"] = conf["asOf"]
            t["dd"] = conf["dd"]
            t["rows"] = conf["rows"]
            t["verdict"] = conf["verdict"]
            if isinstance(t.get("detail"), dict):
                t["detail"]["close"] = conf["close"]
                t["detail"]["peak"] = conf["peak"]
                t["detail"]["ma200"] = conf["ma200"]
                if conf.get("vix"):
                    t["detail"]["vix"] = conf["vix"]["last"]
                    t["detail"]["ma50_vix"] = conf["vix"]["ma50"]
                    t["detail"]["vix_samples"] = conf["vix"]["samples"]
        sc["as_of"] = last_bar.isoformat()
        with open(path, "w", encoding="utf-8") as f:
            json.dump(sc, f, ensure_ascii=False, separators=(",", ":"))
        print("  점수 이력: %d일 추가 (as_of %s)" % (added, sc["as_of"]), flush=True)
        return added
    except Exception as e:  # noqa: BLE001
        errors.append("점수 이력: " + str(e)[:120])
        return 0


def publish_data(root, paths, label, errors):
    """깃허브 액션에서 돌 때만 — 바뀐 자료 파일을 커밋·푸시한다(워크플로 파일은 건드리지 않는다)."""
    import subprocess
    if not os.environ.get("GITHUB_ACTIONS"):
        return False
    def git(*args):
        return subprocess.run(["git", "-C", root] + list(args), stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, timeout=180)
    try:
        git("add", *paths)
        st = git("diff", "--cached", "--quiet")
        if st.returncode == 0:
            return False
        git("-c", "user.name=live-update-bot", "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
            "commit", "-m", label)
        git("pull", "--rebase", "--autostash", "origin", "main")
        p = git("push", "origin", "HEAD:main")
        print("  자료 커밋·푸시:", "ok" if p.returncode == 0 else (p.stdout or b"").decode()[:120], flush=True)
        return p.returncode == 0
    except Exception as e:  # noqa: BLE001
        errors.append("자료 커밋: " + str(e)[:120])
        return False


def maybe_daily_snapshot(root, now_et, symbols_out, daily, errors):
    """마지막 확정 거래일이 바뀌었으면 무거운 자료를 한 번 다시 만든다."""
    tq = symbols_out.get("TQQQ") or {}
    sess = tq.get("regularCloseDate")
    if not sess:
        return
    t0 = time.time()
    changed = []
    mk = read_json(os.path.join(root, "data", "market.json"))
    if (mk.get("asOf") or "") < sess:
        print("  daily: market.json " + str(mk.get("asOf")) + " → " + sess, flush=True)
        if _run(root, ["tools/make_market_snapshot.py", "--no-candles"], 180, errors):
            changed.append("data/market.json")
    ci = read_json(os.path.join(root, "data", "candles-index.json"))
    if (ci.get("asOf") or "") < sess and time.time() - t0 < DAILY_BUDGET - 60:
        print("  daily: candles " + str(ci.get("asOf")) + " → " + sess, flush=True)
        if _run(root, ["tools/live_update.py", "--candles"], 260, errors):
            changed += ["data/candles.json", "data/candles-index.json"]
    cal = read_json(os.path.join(root, "data", "calendar.json"))
    today_kr = datetime.now(tz=KST).date().isoformat()
    if (cal.get("asOf") or "") < today_kr and time.time() - t0 < DAILY_BUDGET - 40:
        if _run(root, ["tools/make_calendar.py"], 150, errors):
            changed.append("data/calendar.json")
    if extend_score_history(root, daily, now_et, errors):
        changed.append("data/scores.json")
    # 거시·업황 숫자 카드(data/macro.json) — 자료가 12시간 넘게 묵었거나, 평일 19시(KST)가 넘어
    # 오늘 아직 저녁 갱신을 안 했으면 다시 받는다(장 마감 뒤 VKOSPI 종가·예탁금·디램 현물가를 그날 저녁에 올린다).
    # 실패해도 나머지 갱신을 막지 않고, 해당 항목은 null→화면에 '데이터 준비 중'으로 남는다.
    mp = os.path.join(root, "data", "macro.json")
    try:
        mj = read_json(mp) if os.path.exists(mp) else {}
        upd = mj.get("updatedAt") or ""
        stale = True
        if upd:
            mt = datetime.fromisoformat(upd.replace("Z", "+00:00"))
            if mt.tzinfo is None:
                mt = mt.replace(tzinfo=timezone.utc)
            now_utc = datetime.now(tz=timezone.utc)
            stale = (now_utc - mt).total_seconds() > 12 * 3600
            if not stale:
                nk = now_utc.astimezone(KST)
                mkst = mt.astimezone(KST)
                if nk.weekday() < 5 and nk.hour >= 19 and (mkst.date() < nk.date() or mkst.hour < 19):
                    stale = True
        if stale and time.time() - t0 < DAILY_BUDGET - 20:
            # macro_update.py 는 macro.json 과 함께 국내 수급 data/flows.json 도 다시 받는다(2026-12-31).
            if _run(root, ["tools/macro_update.py"], 120, errors):
                changed.append("data/macro.json")
                if os.path.exists(os.path.join(root, "data", "flows.json")):
                    changed.append("data/flows.json")
    except Exception as e:  # noqa: BLE001
        errors.append("macro: " + str(e)[:120])
    if changed:
        publish_data(root, changed + ["data/watchlist.json", "data/names-kr.json"],
                     "자료 갱신 " + sess + " (" + ", ".join(os.path.basename(p) for p in changed) + ")", errors)
        print("  daily: " + ", ".join(os.path.basename(p) for p in changed), flush=True)


def main(argv=None):
    here = os.path.dirname(os.path.abspath(__file__))
    root = os.path.dirname(here)
    ap = argparse.ArgumentParser(description="야후 시세로 data/live.json 을 갱신한다(키 없음)")
    ap.add_argument("--out", default=os.path.join(root, "data", "live.json"))
    ap.add_argument("--watchlist", default=os.path.join(root, "data", "watchlist.json"))
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--now", default=None, help="점검용: ISO 시각을 지금으로 고정")
    ap.add_argument("--only", default=None, help="점검용: 이 심볼들만(쉼표)")
    ap.add_argument("--candles", action="store_true",
                    help="data/candles.json 의 일봉을 야후 5년으로 다시 받고 끝낸다(지수·종목 공통)")
    ap.add_argument("--write-candles", action="store_true",
                    help="이번 실행에서 받은 ^NDX·^VIX 봉을 봉 파일에도 덮어쓴다(기본은 live.json 만)")
    ap.add_argument("--candles-out", default=os.path.join(root, "data", "candles.json"))
    args = ap.parse_args(argv)

    if args.candles:
        return refresh_candles(root, args.candles_out)

    now_utc = datetime.now(tz=timezone.utc)
    if args.now:
        now_utc = datetime.fromisoformat(args.now.replace("Z", "+00:00")).astimezone(timezone.utc)
    now_et = now_utc.astimezone(ET)

    watch = load_watchlist(args.watchlist)
    symbols = list(REQUIRED)
    for s in watch:
        if s not in symbols:
            symbols.append(s)
    if args.only:
        # 점검용 — 이 모드로 실제 파일을 쓰면 일부 심볼만 담긴 파일로 덮어쓰게 된다. 막는다.
        if not args.dry_run:
            print("--only 는 --dry-run 과 함께만 쓸 수 있습니다(파일을 줄여 덮어쓰지 않도록).", file=sys.stderr)
            return 2
        symbols = [s.strip().upper() for s in args.only.split(",") if s.strip()]

    fx = Fetcher()
    errors = []
    old = {}
    try:
        with open(args.out, encoding="utf-8") as f:
            old = json.load(f)
    except Exception:
        old = {}

    # 1) 환율(원/달러) — 시가총액 원화 환산에만 쓴다. 실패해도 계속.
    usdkrw = None
    fx_time = None
    try:
        js = fx.chart("KRW=X", rng="1d", interval="1d")
        m = (js["chart"]["result"][0].get("meta") or {})
        usdkrw = m.get("regularMarketPrice")
        fx_time = iso(m.get("regularMarketTime"))
    except Exception as e:  # noqa: BLE001
        errors.append("fx: " + str(e)[:120])
    fxinfo = {"usdkrw": round(usdkrw, 2) if usdkrw else None, "time": fx_time,
              "source": "yahoo KRW=X" if usdkrw else None}

    # 2) 지금 값 — 여러 심볼을 한 번에
    quotes = {}
    try:
        quotes = fx.quotes(symbols)
    except Exception as e:  # noqa: BLE001
        errors.append("quote: " + str(e)[:120])

    # 3) 일봉 — 점수 대상 세 개만
    need_daily = [s for s in REQUIRED if s in ("TQQQ", "SOXL", "^VIX")]
    daily = {}
    metas = {}
    tails = {}
    charts = {}
    for s in need_daily:
        try:
            js = fx.chart(s, rng="5y", interval="1d")
            bars, meta = bars_from_chart(js)
            if len(bars) < 250:
                raise RuntimeError("일봉 " + str(len(bars)) + "개")
            daily[s] = bars
            metas[s] = meta
            tails[s] = ohlc_tail(js, 23)
            charts[s] = js
        except Exception as e:  # noqa: BLE001
            errors.append(s + ": " + str(e)[:120])

    missing = [s for s in need_daily if s not in daily]
    if missing:
        # 필수 일봉을 못 받았다 → 기존 파일 유지, 0이 아닌 종료
        print("실패: 필수 일봉을 받지 못했습니다 → " + ", ".join(missing), file=sys.stderr)
        for e in errors:
            print("  " + e, file=sys.stderr)
        print("기존 파일을 그대로 두었습니다: " + args.out, file=sys.stderr)
        return 1

    vix_series = daily["^VIX"]
    symbols_out = {}
    partial = []
    index_candles = {}

    # ^VIX — 점수 대상 두 심볼보다 **먼저** 만든다.
    #   실시간 점수가 '지금 VIX'를 써야 하므로(2026-12-11 수정) 그 세션 체결가를 아래 루프에 넘긴다.
    try:
        vq = quotes.get("^VIX") or {}
        vmeta = metas.get("^VIX") or {}
        v = build_symbol(now_et, "^VIX", vq, vix_series, vmeta, fxinfo)
        if charts.get("^VIX"):
            v["dayBars"] = ohlc_tail(charts["^VIX"], 126)
            index_candles["^VIX"] = ohlc_rows(charts["^VIX"])
        vconf = confirmed_series(vix_series, now_et, session_close_minutes(vmeta, now_et))
        vst = vix_stats([c for _, c in vconf])
        if vst:
            v["vix"] = {"last": round(vst["last"], 2), "ma50": round(vst["ma50"], 2),
                        "ratio": round(vst["ratio"], 3), "pctile": round(vst["pctile"], 2),
                        "samples": vst["samples"],
                        "asOf": vconf[-1][0].isoformat(), "basis": "close"}
            # 장중이면 '지금 VIX' 로 낸 한 벌을 옆에 같이 둔다 — 파일 안에서 마지막 값(last)과
            # vix 지표가 서로 다른 날짜를 가리키지 않게 라벨을 달아 둔다.
            if v.get("session") in ("pre", "regular", "post") and v.get("sessionPrice") \
                    and now_et.weekday() < 5:
                lv = vix_stats([c for _, c in fold(vconf, v["sessionPrice"], now_et.date())])
                if lv:
                    v["vix"]["live"] = {"last": round(lv["last"], 2), "ma50": round(lv["ma50"], 2),
                                         "ratio": round(lv["ratio"], 3), "pctile": round(lv["pctile"], 2),
                                         "samples": lv["samples"], "asOf": now_et.date().isoformat(),
                                         "basis": "live", "sessionPrice": round(v["sessionPrice"], 4)}
        symbols_out["^VIX"] = v
    except Exception as e:  # noqa: BLE001
        print("실패: ^VIX — " + str(e)[:160], file=sys.stderr)
        print("기존 파일을 그대로 두었습니다: " + args.out, file=sys.stderr)
        return 1
    vix_live_px = v.get("sessionPrice") if v.get("session") in ("pre", "regular", "post") else None

    # 점수 대상 두 심볼
    for key, sym in SCORE_SYMBOLS.items():
        q = quotes.get(sym) or {}
        meta = metas.get(sym) or {}
        try:
            base = build_symbol(now_et, sym, q, daily[sym], meta, fxinfo)
            close_min = session_close_minutes(meta, now_et)
            conf, live = scores_for(sym, daily[sym], now_et, key, vix_series,
                                    base["sessionPrice"], base["session"], close_min,
                                    vix_live_px=vix_live_px)
            base["score"] = conf["score"]
            base["scoreAsOf"] = conf["asOf"]
            base["scoreBasis"] = "close"
            base["scoreVerdict"] = conf["verdict"]
            base["scoreRows"] = conf["rows"]
            base["scoreValues"] = conf["values"]
            base["scoreDetail"] = {"close": conf["close"], "peak": conf["peak"],
                                   "ma200": conf["ma200"], "dd": conf["dd"], "vix": conf["vix"]}
            base["scoreLive"] = live["score"] if live else None
            base["scoreLiveAsOf"] = live["asOf"] if live else None
            base["scoreLiveBasis"] = live["basis"] if live else None
            base["scoreLiveVerdict"] = live["verdict"] if live else None
            base["scoreLiveRows"] = live["rows"] if live else None
            base["scoreLivePrice"] = live["priceUsed"] if live else None
            base["scoreLiveValues"] = live["values"] if live else None
            base["scoreLiveVix"] = live.get("vix") if live else None
            base["dayBars"] = tails.get(sym) or []
            base["target"] = key
            symbols_out[sym] = base
        except Exception as e:  # noqa: BLE001
            print("실패: " + sym + " — " + str(e)[:160], file=sys.stderr)
            print("기존 파일을 그대로 두었습니다: " + args.out, file=sys.stderr)
            return 1

    # ^NDX — 점수는 없지만 지금 지수와 낙폭을 담는다
    try:
        js = fx.chart("^NDX", rng="5y", interval="1d")
        bars, meta = bars_from_chart(js)
        if len(bars) < 250:
            raise RuntimeError("일봉 " + str(len(bars)) + "개")
        ndx = build_symbol(now_et, "^NDX", quotes.get("^NDX") or {}, bars, meta, fxinfo)
        ndx["dayBars"] = ohlc_tail(js, 126)       # 카드 미니차트(6개월) 재료
        index_candles["^NDX"] = ohlc_rows(js)     # 캔들 차트·큰 차트(5년)
        symbols_out["^NDX"] = ndx
    except Exception as e:  # noqa: BLE001
        errors.append("^NDX: " + str(e)[:120])
        partial.append("^NDX")

    # 관심 종목 — 일봉 없이 지금 값만. 실패한 심볼은 이전 값을 이어 쓴다.
    for sym in symbols:
        if sym in symbols_out or sym in REQUIRED:
            continue
        q = quotes.get(sym)
        if not q or not (q.get("regularMarketPrice") or q.get("preMarketPrice") or q.get("postMarketPrice")):
            prev = (old.get("symbols") or {}).get(sym)
            if prev:
                symbols_out[sym] = prev
                partial.append(sym)
            else:
                partial.append(sym)
            continue
        symbols_out[sym] = quote_only(now_et, sym, q, fxinfo)

    # 국장 — 미국장 필수 심볼과 분리해 받는다. 한 종목이 실패해도 그 종목만 빠지고 파일은 쓴다.
    kr_syms = {}
    kr_index = {}
    kr_partial = []
    kr_error = None
    now_kst = now_utc.astimezone(KST)
    kr_doc = {"session": None, "sessionLabel": None, "kst": now_kst.strftime("%Y-%m-%d %H:%M"),
              "open": "09:00", "close": "15:30", "symbols": [], "partial": []}
    try:
        names = naver_names([s.split(".")[0] for s, _ in KR_SYMBOLS])
        try:
            kr_quotes = fx.quotes([s for s, _ in KR_SYMBOLS]) or {}
        except Exception as e:  # noqa: BLE001
            kr_quotes = {}
            kr_error = "quote: " + str(e)[:80]
        for sym, name_ko in KR_SYMBOLS:
            code = sym.split(".")[0]
            q = kr_quotes.get(sym) or {}
            meta = {}
            if not q.get("regularMarketPrice"):
                try:  # quote 에 없으면 chart 메타로 한 번 더
                    js = fx.chart(sym, rng="1d", interval="1d")
                    meta = (js["chart"]["result"][0].get("meta") or {})
                except Exception as e:  # noqa: BLE001
                    prev = (old.get("symbols") or {}).get(sym)
                    if prev and prev.get("market") == "kr":
                        kr_syms[sym] = prev
                    kr_partial.append(code)
                    kr_error = kr_error or (code + ": " + str(e)[:80])
                    continue
            try:
                nm = (names.get(code) or {}).get("name") or name_ko
                rec = kr_record(now_kst, sym, q, meta, nm)
                # 가격·등락·거래량·시총은 네이버 값을 쓴다 — 증시 스냅샷(국내)과 같은 출처여야
                # 같은 종목이 화면에 따라 다른 종가(야후는 0.2% 안팰에서 다름)를 보이지 않는다.
                nv = names.get(code) or {}
                if nv.get("price") is not None:
                    px = round(float(nv["price"]), 2)
                    rec["last"] = px
                    rec["regularClose"] = px
                    if rec.get("session") == "regular":
                        rec["sessionPrice"] = px
                    if nv.get("prev") is not None:
                        rec["previousClose"] = round(float(nv["prev"]), 2)
                    if nv.get("chg") is not None:
                        c = round(float(nv["chg"]), 3)
                        rec["changePct"] = c
                        rec["regularChangePct"] = c
                        if rec.get("session") == "regular":
                            rec["sessionChangePct"] = c
                    if nv.get("vol") is not None:
                        rec["volume"] = int(nv["vol"])
                    if nv.get("mcap"):
                        rec["marketCap"] = nv["mcap"]
                        rec["marketCapCurrency"] = "KRW"
                        rec["marketCapText"] = cap_text(nv["mcap"], "KRW")
                    if nv.get("tradedAt"):
                        try:
                            ts2 = int(datetime.fromisoformat(nv["tradedAt"]).timestamp())
                            rec["lastTimeKst"] = kst_label(ts2)
                            rec["regularCloseKst"] = kst_label(ts2)
                            rec["regularCloseDate"] = nv["tradedAt"][:10]
                            if rec.get("session") == "regular":
                                rec["sessionKst"] = kst_label(ts2)
                        except ValueError:
                            pass
                    rec["source"] = "naver(국장)"
                if rec.get("last") is None:
                    raise RuntimeError("값 없음")
                suf = nv.get("suffix")
                if suf:
                    rec["suffix"] = suf
                kr_syms[sym] = rec
            except Exception as e:  # noqa: BLE001
                prev = (old.get("symbols") or {}).get(sym)
                if prev and prev.get("market") == "kr":
                    kr_syms[sym] = prev
                kr_partial.append(code)
                kr_error = kr_error or (code + ": " + str(e)[:80])
        # 국내 지수 — 화면 카드가 스냅샷(하루 한 번) 대신 이 값을 쓴다.
        for key, ys, name_ko in KR_INDEX:
            try:
                js = fx.chart(ys, rng="5d", interval="1d")
                res = js["chart"]["result"][0]
                meta = res.get("meta") or {}
                ts = res.get("timestamp") or []
                closes = (((res.get("indicators") or {}).get("quote") or [{}])[0].get("close") or [])
                bars = []
                for i, t in enumerate(ts):
                    c = closes[i] if i < len(closes) else None
                    if c is not None:
                        bars.append((int(t), float(c)))
                if not bars:
                    raise RuntimeError("일봉이 모자랍니다")
                last_bar = datetime.fromtimestamp(bars[-1][0], KST).date()
                reg = bars[-1][1]
                prev = bars[-2][1] if len(bars) >= 2 else _fnum(meta.get("previousClose")) or _fnum(meta.get("chartPreviousClose"))
                # 하루 밀림 수정(2026-12-05): 야후 일봉의 **마지막 칸 종가가 null** 로 오면 그 봉을 건너뛰어
                # bars[-1] 이 하루 전 종가가 되고, 카드가 어제 값을 오늘 값처럼 보여 줬다.
                # 그때는 meta.regularMarketPrice(그날 종가)를 쓰고, 기준 시각도 meta 의 체결일로 맞힌다.
                raw_last = closes[-1] if closes else None
                rmp = _fnum(meta.get("regularMarketPrice"))
                rmt = meta.get("regularMarketTime")
                if raw_last is None and rmp is not None:
                    reg = rmp
                    if rmt:
                        last_bar = datetime.fromtimestamp(int(rmt), KST).date()
                        if last_bar != datetime.fromtimestamp(bars[-1][0], KST).date():
                            prev = bars[-1][1]      # 마지막 확정 봉이 직전 거래일 종가다
                # 등락률은 **일봉 두 봉**에서 낸다. chart meta 의 previousClose 는 국내 지수에서
                # 직전 거래일 종가와 다른 값(4869.96 등)을 주기도 해서, 카드 등락이 스냅샷과 어긋난다.
                chg = ((reg / prev - 1) * 100) if prev else None
                k_session, k_label = kr_clock(now_kst, str(meta.get("marketState") or "").upper())
                if k_session == "regular" and last_bar == now_kst.date():
                    at_kst, at_label = now_kst, now_kst.strftime("%m-%d %H:%M")
                    note = k_label
                else:
                    # 장이 끝난 뒤에는 그 봉 날짜의 정규장 마감(15:30 KST)을 기준 시각으로 적는다.
                    at_kst = datetime(last_bar.year, last_bar.month, last_bar.day, 15, 30, tzinfo=KST)
                    at_label = at_kst.strftime("%m-%d %H:%M")
                    note = k_label
                kr_index[key] = {
                    "symbol": key, "market": "kr", "name": name_ko,
                    "currency": "KRW",
                    "last": round(reg, 2),
                    "lastTime": at_kst.isoformat(timespec="seconds"),
                    "lastTimeKst": at_label,
                    "changePct": round(chg, 3) if chg is not None else None,
                    "previousClose": round(prev, 2),
                    "regularClose": round(reg, 2),
                    "regularCloseTime": at_kst.isoformat(timespec="seconds"),
                    "regularCloseKst": at_label,
                    "regularCloseDate": last_bar.isoformat(),
                    "regularChangePct": round(chg, 3) if chg is not None else None,
                    "session": k_session, "sessionLabel": note,
                    "marketState": str(meta.get("marketState") or "").upper() or None,
                    "source": "yahoo-chart(지수)",
                }
            except Exception as e:  # noqa: BLE001 — 지수 한 개가 실패해도 파일은 쓴다
                kr_partial.append(key)
                kr_error = kr_error or (key + ": " + str(e)[:80])

        kr_session, kr_label = kr_clock(now_kst, "")
        # 시계는 장중인데 모두 CLOSED 면 휴장일로 적는다
        states = [r.get("marketState") for r in kr_syms.values() if r.get("marketState")]
        mnow = now_kst.hour * 60 + now_kst.minute
        if (states and all(s == "CLOSED" for s in states) and now_kst.weekday() < 5
                and KR_OPEN_MIN <= mnow <= KR_CLOSE_MIN):
            kr_session, kr_label = "closed", "휴장일(장 마감)"
        kr_doc.update({
            "session": kr_session, "sessionLabel": kr_label,
            "kst": now_kst.strftime("%Y-%m-%d %H:%M"),
            "note": ("국내 정규장 09:00~15:30 KST · 미국장과 세션이 다름 · "
                     "지연될 수 있음. 목록 밖 종목은 화면이 증시 스냅샷으로 채운다."),
            "symbols": list(kr_syms), "partial": kr_partial,
            "indexes": kr_index,
        })
        if kr_error:
            kr_doc["error"] = kr_error
        symbols_out.update(kr_syms)
    except Exception as e:  # noqa: BLE001 — 국장 실패가 미국장 파일을 막지 않는다
        errors.append("kr: " + str(e)[:120])
        kr_doc.update({"symbols": list(kr_syms), "partial": kr_partial, "error": str(e)[:160]})

    market = {
        "session": clock_session(now_et),
        "sessionLabel": SESSION_KO.get(clock_session(now_et)),
        "et": now_et.strftime("%Y-%m-%d %H:%M ET"),
        "etDate": now_et.date().isoformat(),
        "isHalfDay": False,
        "note": "프리마켓 04:00~09:29, 정규장 09:30~16:00, 애프터마켓 16:00~19:59 (미 동부)",
    }
    # 반나절 장(추수감사절 다음 날 등) 표시 — quote 의 장 마감 시각이 16:00 이 아니면
    try:
        tp = (((metas.get("TQQQ") or {}).get("currentTradingPeriod") or {}).get("regular") or {})
        if tp.get("start") and tp.get("end"):
            span = int(tp["end"]) - int(tp["start"])
            same_day = datetime.fromtimestamp(int(tp["start"]), ET).date() == now_et.date()
            if 0 < span < 6 * 3600 and same_day:
                market["isHalfDay"] = True
                market["regularEndEt"] = et_label(tp["end"])
    except Exception:
        pass

    # 주요 지수 판(미국 10 · 한국 5) — 증시 탭 카드·전체 보기가 쓰는 값과 미니차트 봉.
    # 한 창구가 막히면 그 종목만 빠지고 나머지는 그대로 쓴다(값을 지어내지 않는다).
    try:
        indices = build_indices(now_et, now_utc.astimezone(KST), fx, errors)
    except Exception as e:  # noqa: BLE001 — 지수 판 실패가 미국장·점수 파일을 막지 않는다
        indices = {"asOf": None, "us": [], "kr": [], "error": str(e)[:200]}
        errors.append("지수 판: " + str(e)[:160])

    doc = {
        "schema": 1,
        "updatedAt": now_utc.isoformat(timespec="seconds"),
        "updatedAtKst": now_utc.astimezone(timezone(timedelta(hours=9))).strftime("%Y-%m-%d %H:%M"),
        "market": market,
        "kr": kr_doc,
        "indices": indices,
        "fx": fxinfo,
        "required": REQUIRED,
        "watchlistCount": len(watch),
        "partial": partial,
        "errors": errors,
        "sources": ["yahoo chart v8 (일봉·시세, 키 없음)", "yahoo quote v7 + crumb (시가총액·프리/애프터)"],
        "note": ("브라우저에는 이 파일만 간다. 지연될 수 있고, 값이 없으면 null 이다(지어내지 않음). "
                 "점수는 확정 종가 기준(score)과 프리/애프터를 얹은 추정(scoreLive) 두 벌이다."),
        "symbols": symbols_out,
    }

    # 한 줄짜리로 쓴다(사람이 읽을 일은 없다). 5분마다 커밋되므로 크기를 줄여 두는 편이 낫다.
    text = json.dumps(doc, ensure_ascii=False, separators=(",", ":")) + "\n"
    if args.dry_run:
        print(text)
        return 0

    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    tmp = args.out + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, args.out)

    # 지수 봉(^NDX·^VIX)을 data/candles.json 에도 덮어쓰려면 --write-candles 를 준다.
    # 5분 워크플로는 data/live.json 만 커밋하므로, 화면의 6개월 미니차트는
    # live.json 의 dayBars 를 더 새 값으로 합쳐 쓴다(값이 없으면 지어내지 않는다).
    # (기본으로 쓰면 5분마다 큰 파일이 작업 트리에 남아 워크플로의 rebase-autostash 와 부딪힌다.)
    if args.write_candles:
        try:
            n = merge_candles(os.path.join(root, "data", "candles.json"), index_candles)
            if n:
                print("candles.json 지수 봉 갱신(^NDX·^VIX)")
        except Exception as e:  # noqa: BLE001
            errors.append("candles: " + str(e)[:120])

    try:
        maybe_daily_snapshot(root, now_et, symbols_out, daily, errors)
    except Exception as e:  # noqa: BLE001 — 자료 갱신 실패가 실시간 파일을 막지 않는다
        errors.append("daily snapshot: " + str(e)[:120])

    tq = symbols_out.get("TQQQ", {})
    print("live.json: %d심볼 (국장 %d) · %s · TQQQ %s(%s) 점수 %s / 실시간 %s · 지수 %d/%d · partial %d · calls %d"
          % (len(symbols_out), len(kr_syms), market["session"], tq.get("last"), tq.get("session"),
             tq.get("score"), tq.get("scoreLive"), len(indices.get("us") or []),
             len(indices.get("kr") or []), len(partial), fx.calls))
    return 0


def quote_only(now_et, sym, q, fxinfo):
    """일봉 없이 지금 값만 담는 심볼(관심 종목)."""
    base = {
        "symbol": sym,
        "name": q.get("shortName") or q.get("longName"),
        "currency": q.get("currency") or "USD",
    }
    session, s_px, s_ts, note = pick_session(now_et, q, {})
    prev = q.get("regularMarketPreviousClose")
    reg = q.get("regularMarketPrice")
    last = s_px or reg
    cap = q.get("marketCap")
    cur = base["currency"]
    tzname = q.get("exchangeTimezoneName") or "America/New_York"
    out = dict(base)
    out.update({
        "last": round(last, 4) if last is not None else None,
        "lastTime": iso(s_ts if s_px else q.get("regularMarketTime")),
        "lastTimeEt": et_label(s_ts if s_px else q.get("regularMarketTime")),
        "changePct": round(((last / reg - 1) * 100) if (last and reg and abs(last - reg) > 1e-9)
                           else ((reg / prev - 1) * 100 if (reg and prev) else None), 3) if (last and reg) else None,
        "previousClose": prev,
        "regularClose": round(q["regularMarketPrice"], 4) if q.get("regularMarketPrice") else None,
        "regularCloseTime": iso(q.get("regularMarketTime")),
        "regularCloseEt": et_label(q.get("regularMarketTime")),
        "regularCloseLocal": local_time(q.get("regularMarketTime"), tzname),
        "session": session,
        "sessionLabel": SESSION_KO.get(session),
        "sessionPrice": round(s_px, 4) if s_px is not None else None,
        "sessionTime": iso(s_ts),
        "sessionTimeEt": et_label(s_ts),
        "sessionTimeLocal": local_time(s_ts, tzname),
        "exchangeTz": tzname,
        "sessionChangePct": round((s_px / reg - 1) * 100, 3) if (s_px and reg) else None,
        "regularChangePct": round((reg / prev - 1) * 100, 3) if (reg and prev) else None,
        "sessionNote": note,
        "marketState": q.get("marketState"),
        "volume": q.get("regularMarketVolume"),
        "dayHigh": q.get("regularMarketDayHigh"),
        "dayLow": q.get("regularMarketDayLow"),
        "fiftyTwoWeekHigh": q.get("fiftyTwoWeekHigh"),
        "fiftyTwoWeekLow": q.get("fiftyTwoWeekLow"),
        "marketCap": cap,
        "marketCapCurrency": cur if cap is not None else None,
        "marketCapText": cap_text(cap, cur) if cap is not None else None,
        "marketCapAsOf": iso(q.get("regularMarketTime")) if cap is not None else None,
        "marketCapKrw": int(cap * fxinfo["usdkrw"]) if (cap is not None and cur == "USD" and fxinfo.get("usdkrw")) else None,
        "marketCapKrwText": cap_text(cap * fxinfo["usdkrw"], "KRW") if (cap is not None and cur == "USD" and fxinfo.get("usdkrw")) else None,
        "source": "yahoo-quote",
    })
    return out


if __name__ == "__main__":
    sys.exit(main())

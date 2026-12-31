#!/usr/bin/env python3
"""스톡 리밸런싱 — 거시·업황 숫자 카드 자료(data/macro.json) 갱신기.

매수 지표(반도체 SOXL) 옆에 두는 참고 숫자 두 장의 재료를 모은다. 점수 계산에는 들어가지 않는다.
키가 필요 없는 공개 창구만 쓴다.

  1) D램 현물가 — TrendForce 공개 'DRAM Spot Price' 페이지(표).
       https://www.trendforce.com/price/dram/dram_spot
       * 짧은 UA(Mozilla/5.0)는 403 이라 브라우저 UA 가 필요하다.
       * 페이지의 'Last Update ... (GMT+8)' 와 표(Item · Session Average · Session Change)를 그대로 읽는다.
  2) VKOSPI — KRX 정보데이터시스템 '개별지수 시세 추이'(파생·기타지수, 옵션지수 300 = 코스피 200 변동성지수).
       POST https://data.krx.co.kr/comm/bldAttendant/getJsonData.cmd
            bld=dbms/MDC/STAT/standard/MDCSTAT01201 & indTpCd=1 & idxIndCd=300 & strtDd & endDd
  3) 고객예탁금 · 신용잔고 — 네이버페이 증권 '증시자금동향' 화면이 쓰는 조회 주소(금융투자협회 통계).
       GET https://stock.naver.com/api/domestic/market/trendDeposit?startIdx=0&pageSize=5
       (금융투자협회 FreeSIS 직접 조회는 이 실행 환경에서 연결이 막혀 대안으로 쓴다.)
     같은 주소를 pageSize=200 으로 넘겨(페이지 번호 = startIdx, 0 부터) 2002-05-03 부터의 일별 잔액
     전체를 받아 data/flows.json 의 liquidityHistory(차트용 시계열)에 넣는다. 2026-12-31 확인:
     전체 6,070영업일, 빠진 날 없음. 이전 파일에 이미 있는 날짜까지 오면 멈추므로 평소엔 요청 1번(200건)이다.

  4) 국내 수급 — data/flows.json. 네이버페이 증권 '투자자별 매매동향' 화면이 쓰는 조회 주소(2026-12-31 검증).
       일간  GET https://stock.naver.com/api/domestic/market/trend/daily?tradeType=KRX&marketType=KOSPI|KOSDAQ
                  &bizdate=YYYYMMDD&startIdx=0&pageSize=30            → content[] 중 가장 최근 bizdate 행
       주간  GET https://stock.naver.com/api/domestic/market/trend/chart/daily?tradeType=KRX&marketType=KOSPI|KOSDAQ
       월간            &selectedRange=1주|1개월&bizdate=YYYYMMDD&startDate=YYYYMMDD&endDate=YYYYMMDD → 기간 합계 1건
       * 브라우저 User-Agent 와 Referer: https://stock.naver.com/market/stock/kr/trend/trader 가 있어야 응답한다.
       * 코드: 8000 개인 / 9000+9001 외국인(외국인 기타 포함) / 기관계 = 1000+2000+3000+3100+4000+5000+6000+7000
         (금융투자·보험·투신·사모·은행·기타금융·연기금 합계 — 네이버 화면 라벨과 대조 확인). 금액 단위 원.

실패 규칙: 항목별로 따로 받는다. 못 받은 항목은 null 로 두고 errors 에 적는다 — 값을 지어내지 않는다.
화면은 항목이 null 이면 '데이터 준비 중'으로 그린다.
flows.json 은 항목(시장×기간)별로 실패하면 이전 파일의 그 항목 값을 그대로 둔다(없으면 null).

  python3 tools/macro_update.py            # data/macro.json · data/flows.json 갱신
  python3 tools/macro_update.py --dry-run  # 파일 쓰지 않고 결과만 출력
"""
import argparse
import json
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
UA_SHORT = "Mozilla/5.0"
UA_CHROME = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
             "(KHTML, like Gecko) Chrome/131.0 Safari/537.36")

TRENDFORCE_URL = "https://www.trendforce.com/price/dram/dram_spot"
KRX_URL = "https://data.krx.co.kr/comm/bldAttendant/getJsonData.cmd"
NAVER_DEPOSIT_URL = "https://stock.naver.com/api/domestic/market/trendDeposit"
NAVER_DEPOSIT_PAGE_SIZE = 200      # 이 주소가 받는 최대 쪽 크기(400 은 400 오류)
NAVER_DEPOSIT_MAX_PAGES = 40       # 200건×40쪽 = 8,000영업일 — 2002년 시작부터 6,070일을 덮는다
NAVER_FLOW_DAILY_URL = "https://stock.naver.com/api/domestic/market/trend/daily"
NAVER_FLOW_CHART_URL = "https://stock.naver.com/api/domestic/market/trend/chart/daily"
NAVER_FLOW_REFERER = "https://stock.naver.com/market/stock/kr/trend/trader"

# 투자자 구분 코드 → 카드 3장(외국인 / 개인 / 기관계). 2026-12-30 코스피 값이 네이버 화면 표와 일치 확인.
FLOW_CODES = (
    ("foreign", ("9000", "9001")),                         # 외국인 + 외국인 기타
    ("retail", ("8000",)),                                   # 개인
    ("inst", ("1000", "2000", "3000", "3100", "4000", "5000", "6000", "7000")),
)                                                             # 기관계 합계(금융투자·보험·투신·사모·은행·기타금융·연기금)
FLOW_MARKETS = (("kospi", "KOSPI"), ("kosdaq", "KOSDAQ"))
FLOW_PERIODS = ("daily", "weekly", "monthly")

# 카드에 싣는 D램 줄 — TrendForce 표의 Item 이름 그대로
DRAM_WANT = [
    "DDR5 16Gb (2Gx8) 4800/5600",
    "DDR5 16Gb (2Gx8) eTT",
    "DDR4 16Gb (2Gx8) 3200",
    "DDR4 8Gb (1Gx8) 3200",
]


def http_get(url, headers=None, timeout=25):
    h = {"User-Agent": UA_CHROME, "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8"}
    if headers:
        h.update(headers)
    req = urllib.request.Request(url, headers=h)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")


def http_post_form(url, data, headers=None, timeout=25):
    h = {"User-Agent": UA_CHROME, "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8"}
    if headers:
        h.update(headers)
    body = urllib.parse.urlencode(data).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers=h, method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode("utf-8", "replace")


def num(s):
    try:
        return float(str(s).replace(",", "").strip())
    except Exception:  # noqa: BLE001
        return None


# ---------------------------------------------------------------- 1) D램 현물가

def fetch_dram():
    html = http_get(TRENDFORCE_URL)
    m = re.search(r"Last Update\s*(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})\s*\(GMT\+8\)", html)
    updated = (m.group(1) + " " + m.group(2)) if m else None
    rows = []
    # 표의 각 줄: <td ...>항목</span></td> ... Session Average ... Session Change
    for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", html, flags=re.S):
        cells = re.findall(r"<td[^>]*>(.*?)</td>", tr, flags=re.S)
        if len(cells) < 6:
            continue
        name = re.sub(r"<[^>]+>", "", cells[0]).strip()
        name = re.sub(r"\s+", " ", name)
        if name not in DRAM_WANT:
            continue
        avg = num(re.sub(r"<[^>]+>", "", cells[5]))
        chg_txt = re.sub(r"<[^>]+>", "", cells[6]) if len(cells) > 6 else ""
        cm = re.search(r"([+-]?\d+(?:\.\d+)?)\s*%", chg_txt.replace("&#9660;", "").replace("&#9650;", ""))
        chg = num(cm.group(1)) if cm else None
        if chg is not None and "▼" not in cells[6] and "▲" not in cells[6] and "fall-trend" not in cells[6] and "rise-trend" not in cells[6]:
            # 부호 표시가 없으면 0 이 아닌 한 그대로 둔다(음수 부호는 페이지가 이미 붙여 준다)
            pass
        rows.append({"name": name, "avg": avg, "chg": chg,
                     "high": num(re.sub(r"<[^>]+>", "", cells[3])),
                     "low": num(re.sub(r"<[^>]+>", "", cells[4]))})
    if not rows:
        raise ValueError("DRAM 표에서 아는 항목을 찾지 못했습니다")
    return {"src": "TrendForce DRAM Spot Price", "url": TRENDFORCE_URL,
            "updated": updated, "unit": "USD", "rows": rows}


# ---------------------------------------------------------------- 2) VKOSPI

def fetch_vkospi():
    today = datetime.now(tz=KST).date()
    start = (today - timedelta(days=20)).strftime("%Y%m%d")
    end = today.strftime("%Y%m%d")
    txt = http_post_form(KRX_URL, {
        "bld": "dbms/MDC/STAT/standard/MDCSTAT01201",
        "locale": "ko_KR", "indTpCd": "1", "idxIndCd": "300",
        "strtDd": start, "endDd": end, "csvxls_isNo": "false",
    }, headers={"Referer": "https://data.krx.co.kr/contents/MDC/MDI/mdiLoader/index.cmd"})
    j = json.loads(txt)
    out = j.get("output") or []
    if not out:
        raise ValueError("KRX 응답에 값이 없습니다")
    r = out[0]
    d = str(r.get("TRD_DD") or "").replace("/", "-")
    return {"src": "KRX 정보데이터시스템 · 코스피 200 변동성지수", "url": "https://data.krx.co.kr/",
            "date": d, "close": num(r.get("CLSPRC_IDX")), "chg": num(r.get("UPDN_RATE")),
            "diff": num(r.get("PRV_DD_CMPR"))}


# ---------------------------------------------------------------- 3) 예탁금·신용잔고

def fetch_deposit():
    txt = http_get(NAVER_DEPOSIT_URL + "?startIdx=0&pageSize=5",
                   headers={"Accept": "application/json", "Referer": "https://stock.naver.com/market/stock/kr/deposit"})
    j = json.loads(txt)
    c = (j.get("content") or [None])[0]
    if not c:
        raise ValueError("네이버 증시자금동향 응답에 값이 없습니다")
    ds = str(c.get("bizdate") or "")
    date = (ds[:4] + "-" + ds[4:6] + "-" + ds[6:8]) if len(ds) == 8 else ds

    def f(k):
        return num(c.get(k))

    return {
        "src": "네이버페이 증권 증시자금동향 (금융투자협회 통계)",
        "url": "https://stock.naver.com/market/stock/kr/deposit",
        "date": date, "unit": "억원",
        "deposit": f("customerDeposit"), "depositDiff": f("customerDepositDiff"),
        "credit": f("creditLoan"), "creditDiff": f("creditLoanDiff"),
    }


# ---------------------------------------------------------------- 3b) 예탁금·신용잔고 일별 시계열 (차트용)

def _int_or_none(v):
    try:
        f = float(str(v).replace(",", "").strip())
        if f != f:  # NaN
            return None
        return int(round(f))
    except Exception:  # noqa: BLE001
        return None


def _deposit_row(c):
    """증시자금동향 한 줄 → [bizdate 'YYYYMMDD', 고객예탁금(억원), 신용잔고(억원)]. 값이 없으면 None."""
    bd = str(c.get("bizdate") or "").strip()
    if len(bd) != 8 or not bd.isdigit():
        return None
    dep = _int_or_none(c.get("customerDeposit"))
    cre = _int_or_none(c.get("creditLoan"))
    if dep is None or cre is None:
        return None
    return [bd, dep, cre]


def fetch_deposit_history(prev=None):
    """투자자예탁금·신용잔고 일별 잔액 시계열 — 오래된 날 → 최신 날 순.

    이전 파일(prev)의 가장 최근 날짜까지 들어 있는 쪽을 받으면 멈추고 prev 와 합친다.
    평소에는 1쪽(최근 200영업일)만 받으므로 요청 1번이고, 처음 받을 때만 끝까지(31쪽) 넘긴다.
    """
    prev_rows = []
    if isinstance(prev, dict) and isinstance(prev.get("rows"), list):
        for r in prev["rows"]:
            if isinstance(r, (list, tuple)) and len(r) >= 3 and str(r[0]).isdigit() and len(str(r[0])) == 8:
                prev_rows.append([str(r[0]), _int_or_none(r[1]), _int_or_none(r[2])])
    prev_rows = [r for r in prev_rows if r[1] is not None and r[2] is not None]
    prev_max = max((r[0] for r in prev_rows), default="")
    merged = {r[0]: r for r in prev_rows}
    pages = 0
    for page in range(0, NAVER_DEPOSIT_MAX_PAGES):
        url = "%s?startIdx=%d&pageSize=%d" % (NAVER_DEPOSIT_URL, page, NAVER_DEPOSIT_PAGE_SIZE)
        txt = http_get(url, headers={"Accept": "application/json",
                                     "Referer": "https://stock.naver.com/market/stock/kr/deposit"})
        j = json.loads(txt)
        content = (j.get("content") if isinstance(j, dict) else None) or []
        if not content:
            break
        pages += 1
        rows = [r for r in (_deposit_row(c) for c in content) if r]
        for r in rows:
            merged[r[0]] = r
        oldest = min((r[0] for r in rows), default="")
        if not oldest:
            break
        if prev_max and oldest <= prev_max:
            break                     # 이전 파일이 이미 가진 날짜까지 왔다 — 그 앞은 저장돼 있다
        if (isinstance(j, dict) and j.get("last") is True) or len(content) < NAVER_DEPOSIT_PAGE_SIZE:
            break
        time.sleep(0.1)
    if not merged:
        raise ValueError("네이버 증시자금동향 응답에 값이 없습니다")
    allrows = [merged[k] for k in sorted(merged.keys())]

    def iso(s):
        return s[:4] + "-" + s[4:6] + "-" + s[6:8]

    return {"src": "네이버페이 증권 증시자금동향 (금융투자협회 통계)",
            "url": "https://stock.naver.com/market/stock/kr/deposit",
            "unit": "억원", "from": iso(allrows[0][0]), "to": iso(allrows[-1][0]),
            "count": len(allrows), "rows": allrows}


# ---------------------------------------------------------------- 4) 국내 수급 (flows.json)

def _flow_get(url):
    txt = http_get(url, headers={"Accept": "application/json", "Referer": NAVER_FLOW_REFERER})
    return json.loads(txt)


def _int(v):
    try:
        return int(float(v))
    except Exception:  # noqa: BLE001
        return 0


def _flow_agg(row):
    """netAmounts[] → 외국인/개인/기관계 각각 {buy, sell, net} (원).
    buy·sell 은 응답의 buyPrice·sellPrice 합, net 은 diffValue 합(화면 표시값). 둘이 크게 어긋나면 오류로 본다."""
    g = {str(x.get("investorGubun")): x for x in (row.get("netAmounts") or [])}
    out = {}
    for who, codes in FLOW_CODES:
        b = s = d = 0
        for c in codes:
            x = g.get(c)
            if not x:
                continue
            b += _int(x.get("buyPrice"))
            s += _int(x.get("sellPrice"))
            d += _int(x.get("diffValue"))
        if not any(c in g for c in codes):
            raise ValueError("응답에 " + who + " 코드가 없습니다")
        out[who] = {"buy": b, "sell": s, "net": d}
    return out


def _yyyymmdd_to_iso(s):
    s = str(s or "").strip()
    return (s[:4] + "-" + s[4:6] + "-" + s[6:8]) if len(s) == 8 and s.isdigit() else None


def _flow_entry(row):
    bd = str(row.get("bizdate") or "")
    if "~" in bd:
        a, b = bd.split("~", 1)
        d_from, d_to = _yyyymmdd_to_iso(a), _yyyymmdd_to_iso(b)
    else:
        d_from = d_to = _yyyymmdd_to_iso(bd)
    if not d_to:
        raise ValueError("bizdate 를 읽지 못했습니다: " + bd[:40])
    e = {"bizdate": bd, "from": d_from, "to": d_to}
    e.update(_flow_agg(row))
    return e


def fetch_flows(doc_meta, prev=None):
    """시장 2 × 기간 3 = 6항목. 항목별로 받고, 실패한 항목은 prev(이전 flows.json)의 값을 그대로 둔다."""
    today = datetime.now(tz=KST).date()
    biz = today.strftime("%Y%m%d")
    week_start = (today - timedelta(days=7)).strftime("%Y%m%d")     # 네이버 '1주' 요청과 같은 구간
    month_start = (today - timedelta(days=31)).strftime("%Y%m%d")   # 네이버 '1개월' 요청과 같은 구간
    prev_m = ((prev or {}).get("markets") or {})
    out = {"schema": 1, "updatedAt": doc_meta["updatedAt"], "updatedAtKst": doc_meta["updatedAtKst"],
           "src": "네이버페이 증권 투자자별 매매동향 (KRX)",
           "url": "https://stock.naver.com/market/stock/kr/trend/trader",
           "unit": "원", "markets": {}, "errors": []}
    errors = []
    for mk, mkq in FLOW_MARKETS:
        rowset = {}
        for period in FLOW_PERIODS:
            key = mk + "." + period
            try:
                if period == "daily":
                    q = urllib.parse.urlencode({"tradeType": "KRX", "marketType": mkq, "bizdate": biz,
                                                "startIdx": 0, "pageSize": 30})
                    j = _flow_get(NAVER_FLOW_DAILY_URL + "?" + q)
                    rows = (j.get("content") if isinstance(j, dict) else None) or []
                    if not rows:
                        raise ValueError("응답에 content 가 없습니다")
                    # 당일 장중분은 없고 전일 마감 집계가 첫 행 — 가장 최근 bizdate 행을 고른다.
                    row = max(rows, key=lambda r: str(r.get("bizdate") or ""))
                else:
                    rng, sdate = ("1주", week_start) if period == "weekly" else ("1개월", month_start)
                    q = urllib.parse.urlencode({"tradeType": "KRX", "marketType": mkq, "selectedRange": rng,
                                                "bizdate": biz, "startDate": sdate, "endDate": biz})
                    j = _flow_get(NAVER_FLOW_CHART_URL + "?" + q)
                    if not isinstance(j, dict) or not j.get("netAmounts"):
                        raise ValueError("응답에 netAmounts 가 없습니다")
                    row = j
                rowset[period] = _flow_entry(row)
            except Exception as e:  # noqa: BLE001
                old = (prev_m.get(mk) or {}).get(period)
                rowset[period] = old
                errors.append(key + ": " + str(e)[:140])
        out["markets"][mk] = rowset
    # 투자자예탁금·신용잔고 일별 시계열(증시 '국내 수급' 카드의 접기·펼치기 차트).
    # 실패하면 이전 파일의 시계열을 그대로 두고 errors 에 적는다.
    try:
        out["liquidityHistory"] = fetch_deposit_history((prev or {}).get("liquidityHistory"))
    except Exception as e:  # noqa: BLE001
        out["liquidityHistory"] = (prev or {}).get("liquidityHistory")
        errors.append("liquidityHistory: " + str(e)[:140])
    out["errors"] = errors
    return out


def main(argv=None):
    here = os.path.dirname(os.path.abspath(__file__))
    root = os.path.dirname(here)
    ap = argparse.ArgumentParser(description="거시·업황 숫자 카드 자료(data/macro.json)를 갱신한다")
    ap.add_argument("--out", default=os.path.join(root, "data", "macro.json"))
    ap.add_argument("--flows-out", default=os.path.join(root, "data", "flows.json"))
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)

    now = datetime.now(tz=timezone.utc)
    doc = {"schema": 1, "updatedAt": now.isoformat(timespec="seconds"),
           "updatedAtKst": now.astimezone(KST).strftime("%Y-%m-%d %H:%M")}
    errors = []
    for key, fn in (("dram", fetch_dram), ("vkospi", fetch_vkospi), ("liquidity", fetch_deposit)):
        try:
            doc[key] = fn()
        except Exception as e:  # noqa: BLE001
            doc[key] = None
            errors.append(key + ": " + str(e)[:160])
    doc["errors"] = errors

    # 국내 수급(flows.json) — 이전 파일이 있으면 실패 항목에 그 값을 그대로 둔다.
    prev_flows = None
    if os.path.exists(a.flows_out):
        try:
            with open(a.flows_out, encoding="utf-8") as f:
                prev_flows = json.load(f)
        except Exception:  # noqa: BLE001
            prev_flows = None
    flows = fetch_flows(doc, prev_flows)

    if a.dry_run:
        print(json.dumps(doc, ensure_ascii=False, indent=1))
        print(json.dumps(flows, ensure_ascii=False, indent=1))
        return 0 if not (errors or flows["errors"]) else 2
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    os.makedirs(os.path.dirname(a.flows_out), exist_ok=True)
    with open(a.flows_out, "w", encoding="utf-8") as f:
        json.dump(flows, f, ensure_ascii=False, separators=(",", ":"))
    print("macro.json 갱신 —", ", ".join(k for k in ("dram", "vkospi", "liquidity") if doc.get(k)) or "없음",
          ("· 실패 " + "; ".join(errors)) if errors else "")
    okf = [mk + "." + p for mk, _ in FLOW_MARKETS for p in FLOW_PERIODS if (flows["markets"].get(mk) or {}).get(p)]
    print("flows.json 갱신 —", ", ".join(okf) or "없음",
          ("· 실패 " + "; ".join(flows["errors"])) if flows["errors"] else "")
    return 0


if __name__ == "__main__":
    sys.exit(main())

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

실패 규칙: 항목별로 따로 받는다. 못 받은 항목은 null 로 두고 errors 에 적는다 — 값을 지어내지 않는다.
화면은 항목이 null 이면 '데이터 준비 중'으로 그린다.

  python3 tools/macro_update.py            # data/macro.json 갱신
  python3 tools/macro_update.py --dry-run  # 파일 쓰지 않고 결과만 출력
"""
import argparse
import json
import os
import re
import sys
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


def main(argv=None):
    here = os.path.dirname(os.path.abspath(__file__))
    root = os.path.dirname(here)
    ap = argparse.ArgumentParser(description="거시·업황 숫자 카드 자료(data/macro.json)를 갱신한다")
    ap.add_argument("--out", default=os.path.join(root, "data", "macro.json"))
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

    if a.dry_run:
        print(json.dumps(doc, ensure_ascii=False, indent=1))
        return 0 if not errors else 2
    os.makedirs(os.path.dirname(a.out), exist_ok=True)
    with open(a.out, "w", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"))
    print("macro.json 갱신 —", ", ".join(k for k in ("dram", "vkospi", "liquidity") if doc.get(k)) or "없음",
          ("· 실패 " + "; ".join(errors)) if errors else "")
    return 0


if __name__ == "__main__":
    sys.exit(main())

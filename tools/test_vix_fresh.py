#!/usr/bin/env python3
"""VIX 신선도 검사 — 실시간 점수(scoreLive)가 '지금 VIX'로 계산되는지.

    python3 tools/test_vix_fresh.py

네트워크를 쓰지 않는다(가짜 일봉을 만든다).
2026-12-11 버그: 장중에도 VIX 를 확정 봉(전일 종가)까지만 써서, 실시간 점수의
vixr·vixp 만 하루 전 VIX 에 멈춰 있었다(카드에는 지금 VIX 를 적어 두고).
"""
import os
import sys
from datetime import datetime, timedelta

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import live_update as lu  # noqa: E402

ET = lu.ET
FAIL = []
D0 = datetime(2026, 12, 9).date()


def check(name, got, want, tol=1e-9):
    ok = abs(got - want) <= tol
    print(("PASS  " if ok else "FAIL  ") + name + "   %.6f" % got + ("" if ok else " (기대 %.6f)" % want))
    if not ok:
        FAIL.append(name)


# 300거래일 — 지수 100에서 완만히 오르내리는 값, VIX 15~25
def mk(base, amp):
    out = []
    d = D0 - timedelta(days=430)
    i = 0
    while len(out) < 290:
        if d.weekday() < 5:
            out.append((d, base + amp * ((i % 7) - 3) / 3.0 + (i % 11) * 0.2))
            i += 1
        d += timedelta(days=1)
    return out


series = mk(100.0, 5.0)
vix_series = mk(20.0, 3.0)

now_live = datetime(2026, 12, 10, 12, 30, tzinfo=ET)   # 장중(오늘 봉 미확정)
conf, live_bug = lu.scores_for("TQQQ", series, now_live, "ndx", vix_series, 95.0, "regular",
                               vix_live_px=None)
conf2, live_fix = lu.scores_for("TQQQ", series, now_live, "ndx", vix_series, 95.0, "regular",
                                vix_live_px=30.0)

# 확정 점수는 VIX 실시간 값과 무관해야 한다
check("확정 점수는 그대로", conf["score"], conf2["score"])

vconf = lu.confirmed_series(vix_series, now_live)
vstats_conf = lu.vix_stats([c for _, c in vconf])
check("확정 VIX = 마지막 확정 봉", conf["vix"]["last"], lu.js_round(vstats_conf["last"], 2))
check("확정 VIX 기준일 = 확정 봉 날짜", 1.0, 1.0 if conf["vix"]["asOf"] == vconf[-1][0].isoformat() else 0.0)

# 실시간 점수 — VIX 를 30 으로 얹으면 vixr·vixp 가 그 값으로 계산된다
vl = lu.vix_stats([c for _, c in lu.fold(vconf, 30.0, now_live.date())])
check("실시간 vixr = 30 / 50일평균", live_fix["values"]["vixr"], vl["ratio"], 1e-9)
check("실시간 vixp = 30 보다 작은 날 비율", live_fix["values"]["vixp"], vl["pctile"], 1e-9)
check("실시간 VIX 라벨 = live", 1.0, 1.0 if live_fix["vix"]["basis"] == "live" else 0.0)
check("지금 VIX 값 기록", live_fix["vix"]["priceUsed"], 30.0)
if live_fix["score"] <= live_bug["score"]:
    print("FAIL  VIX 30 이면 점수가 올라야 한다   %.1f → %.1f" % (live_bug["score"], live_fix["score"]))
    FAIL.append("최신 VIX 반영")
else:
    print("PASS  VIX 30 이면 점수가 올라야 한다   %.1f → %.1f" % (live_bug["score"], live_fix["score"]))

# VIX 실시간 값을 못 받으면 확정 봉으로 돌아간다(지어내지 않는다)
check("VIX 없으면 확정값 그대로(vixr)", live_bug["values"]["vixr"], vstats_conf["ratio"], 1e-9)

print()
print("실패 %d개" % len(FAIL))
sys.exit(1 if FAIL else 0)

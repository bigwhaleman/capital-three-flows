#!/usr/bin/env python3
"""Build TIC Table 5 / Table 1 custody valuation-stripped residual & broad custody basket dataset.

Official primary sources (allowlisted):
1. U.S. Treasury TIC Table 5 (Major Foreign Holders of Treasury Securities, Billions of USD):
   https://ticdata.treasury.gov/Publish/slt_table5.txt
2. U.S. Treasury TIC Table 1 (U.S. Transactions with Foreigners in Long-Term Securities, Millions of USD):
   https://ticdata.treasury.gov/Publish/slt_table1.txt
   (with local hash-verified gzip fallback in site/data/sources/<sha256>.gz)
3. U.S. Treasury Daily Par Yield Curve Rates CSV (2025 & 2026):
   https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/{year}/all?type=daily_treasury_yield_curve&field_tdr_date_value={year}&page&_format=csv

All monetary stocks and flows are normalized to USD 100 million (亿美元) using exact Decimal arithmetic.
"""
import argparse
import csv
import gzip
import hashlib
import io
import json
import os
import re
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
SITE = ROOT.parent
DEFAULT_OUT = SITE / 'data' / 'custody-residual.json'

TIC_TABLE5_URL = 'https://ticdata.treasury.gov/Publish/slt_table5.txt'
TIC_TABLE1_URL = 'https://ticdata.treasury.gov/Publish/slt_table1.txt'
LOCAL_T1_SHA256 = 'a47fd809d67a2bb51ef86135916b0f52af84d2830a9c439c8a35ffdee332f7c8'

ALLOWED_HOSTS = {
    'ticdata.treasury.gov',
    'home.treasury.gov',
}

DEFAULT_DURATION = 5.2

REGION_SPECS = [
    {
        'key': 'cn',
        'name': '中国内地',
        'short_name': '中国内地',
        'full_name': '中国内地（China, Mainland）',
        'tic_table5_name': 'China, Mainland',
        'tic_table1_code': '41408',
        'role': '直接报告与在岸/近岸名义托管口径',
    },
    {
        'key': 'hk',
        'name': '中国香港',
        'short_name': '中国香港',
        'full_name': '中国香港（Hong Kong）',
        'tic_table5_name': 'Hong Kong',
        'tic_table1_code': '42005',
        'role': '亚太离岸金融与托管结算枢纽口径',
    },
    {
        'key': 'be',
        'name': '比利时·Euroclear 枢纽',
        'short_name': '比利时·Euroclear',
        'full_name': '比利时（Belgium · Euroclear 国际托管枢纽）',
        'tic_table5_name': 'Belgium',
        'tic_table1_code': '10251',
        'role': 'Euroclear 国际中央证券存管（ICSD）所在地口径',
    },
    {
        'key': 'lu',
        'name': '卢森堡·Clearstream 枢纽',
        'short_name': '卢森堡·Clearstream',
        'full_name': '卢森堡（Luxembourg · Clearstream 国际托管枢纽）',
        'tic_table5_name': 'Luxembourg',
        'tic_table1_code': '11703',
        'role': 'Clearstream 国际中央证券存管与欧洲基金注册枢纽口径',
    },
    {
        'key': 'uk',
        'name': '英国·伦敦托管枢纽',
        'short_name': '英国·伦敦',
        'full_name': '英国（United Kingdom · 伦敦国际交易与托管枢纽）',
        'tic_table5_name': 'United Kingdom',
        'tic_table1_code': '13005',
        'role': '伦敦国际一级经纪商、清算银行与离岸托管中心口径',
    },
    {
        'key': 'ky',
        'name': '开曼群岛·离岸基金枢纽',
        'short_name': '开曼群岛',
        'full_name': '开曼群岛（Cayman Islands · 离岸基金注册枢纽）',
        'tic_table5_name': 'Cayman Islands',
        'tic_table1_code': '36137',
        'role': '全球离岸宏观/相对价值对冲基金与资管工具注册地口径',
    },
    {
        'key': 'world',
        'name': '外国投资者合计',
        'short_name': '外国投资者合计',
        'full_name': '外国投资者合计（Grand Total）',
        'tic_table5_name': 'Grand Total',
        'tic_table1_code': '99996',
        'role': 'TIC 全球外国居民与官方机构持有/净交易美债总计口径',
    },
]

BASKET_SPECS = [
    {
        'key': 'cnhk',
        'name': '中港合计（CN+HK）',
        'short_name': '中港合计',
        'members': ['cn', 'hk'],
        'role': '中国内地与香港两地名义美债托管与净买卖合计，剔除陆港间初级分流但未覆盖欧美离岸托管枢纽。',
    },
    {
        'key': 'cnhk_belu',
        'name': '中港+比卢欧洲托管篮子（CN+HK+BE+LU）',
        'short_name': '中港+比卢篮子',
        'members': ['cn', 'hk', 'be', 'lu'],
        'role': '合并中国内地、中国香港与比利时（Euroclear）、卢森堡（Clearstream）两大欧洲国际中央证券存管枢纽，用于观测中港减持与欧洲托管中心异动的镜像对冲关系（注：比卢含全球多国资产，非中资专属）。',
    },
    {
        'key': 'cnhk_offshore6',
        'name': '广义六地对照篮子（CN+HK+BE+LU+UK+KY）',
        'short_name': '广义六地篮子',
        'members': ['cn', 'hk', 'be', 'lu', 'uk', 'ky'],
        'role': '在欧洲双托管枢纽基础上进一步并入伦敦交易中心与开曼离岸基金枢纽的六地广义对照池，作为全球主要离岸托管与杠杆基金集散地的上限背景参照。',
    },
]

ANCHOR_2026_09_YI_USD = {
    'cn': Decimal('5639.0'),
    'hk': Decimal('2492.0'),
    'be': Decimal('5079.0'),
    'lu': Decimal('4450.0'),
    'uk': Decimal('9858.0'),
    'ky': Decimal('4868.0'),
    'world': Decimal('92412.0'),
}


def utcnow() -> str:
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def us_yield_url(year: int) -> str:
    return (
        f'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/'
        f'daily-treasury-rates.csv/{year}/all?type=daily_treasury_yield_curve'
        f'&field_tdr_date_value={year}&page&_format=csv'
    )


def period_ok(s: str) -> str:
    s = s.strip()
    if not re.fullmatch(r'\d{4}-\d{2}(?:-\d{2})?', s):
        raise ValueError(f'Invalid observation period: {s!r}')
    d = date.fromisoformat(s if len(s) == 10 else s + '-01')
    if d > datetime.now(timezone.utc).date():
        raise ValueError(f'Future observation period: {s!r}')
    return s


def us_date_to_iso(s: str) -> str:
    m = re.fullmatch(r'(\d{2})/(\d{2})/(\d{4})', str(s).strip())
    if not m:
        raise ValueError(f'Invalid MM/DD/YYYY date: {s!r}')
    mo, da, yr = m.groups()
    return period_ok(f'{yr}-{mo}-{da}')


def dec(s: str) -> Decimal:
    cleaned = str(s).replace(',', '').strip()
    if not cleaned or cleaned.lower() in ('n.a.', 'nd', 'null', 'none'):
        raise ValueError(f'Missing numeric value: {s!r}')
    val = Decimal(cleaned)
    if not val.is_finite():
        raise ValueError(f'Non-finite Decimal value: {s!r}')
    return val


def fetch_raw_url(url: str) -> bytes:
    host = url.split('/')[2]
    if host not in ALLOWED_HOSTS:
        raise ValueError(f'Host not in allowlist: {host}')
    req = Request(
        url,
        headers={
            'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) CapitalFlowLab/2.8',
            'Accept': 'text/plain, text/csv, application/json, */*',
        },
    )
    with urlopen(req, timeout=25) as resp:
        raw = resp.read(6_000_001)
        if len(raw) > 6_000_000:
            raise ValueError(f'Payload exceeds 6MB safety cap: {url}')
        final_host = resp.url.split('/')[2]
        if final_host not in ALLOWED_HOSTS:
            raise ValueError(f'Unexpected redirect host: {final_host}')
        return raw


def load_table1_raw(prefer_local: bool = False) -> tuple[bytes, str]:
    gz_path = SITE / 'data' / 'sources' / f'{LOCAL_T1_SHA256}.gz'
    prov_path = SITE / 'data' / 'provenance' / 'src_tic_table1.txt'
    if not prefer_local:
        try:
            raw = fetch_raw_url(TIC_TABLE1_URL)
            return raw, 'official_live_https'
        except Exception:
            pass
    if gz_path.exists():
        raw = gzip.decompress(gz_path.read_bytes())
        if hashlib.sha256(raw).hexdigest() != LOCAL_T1_SHA256:
            raise ValueError('Local gzipped TIC Table 1 SHA-256 mismatch')
        return raw, f'local_verified_gz:{gz_path.relative_to(SITE.parent)}'
    if prov_path.exists():
        raw = prov_path.read_bytes()
        if hashlib.sha256(raw).hexdigest() != LOCAL_T1_SHA256:
            raise ValueError('Local provenance TIC Table 1 SHA-256 mismatch')
        return raw, f'local_verified_provenance:{prov_path.relative_to(SITE.parent)}'
    raise RuntimeError('Unable to obtain TIC Table 1 from live URL or local verified archive')


def parse_table5_all(raw: bytes) -> tuple[list[str], dict[str, dict[str, Decimal]]]:
    text = raw.decode('utf-8-sig')
    lines = text.splitlines()
    if 'Billions of dollars' not in text[:800] or 'Table 5' not in text[:150]:
        raise ValueError('TIC Table 5 unit or header schema changed')
    header_line = next((s for s in lines if s.startswith('Country\t')), None)
    if not header_line:
        raise ValueError('TIC Table 5 Country header row missing')
    periods = [period_ok(x) for x in header_line.split('\t')[1:] if x.strip()]
    if len(set(periods)) != len(periods) or len(periods) < 13:
        raise ValueError(f'TIC Table 5 insufficient or duplicate periods: {periods}')
    sorted_periods = sorted(periods)
    for i in range(1, len(sorted_periods)):
        y0, m0 = map(int, sorted_periods[i - 1].split('-'))
        y1, m1 = map(int, sorted_periods[i].split('-'))
        if (y1, m1) != (y0 + (m0 == 12), m0 % 12 + 1):
            raise ValueError(f'Non-consecutive Table 5 periods: {sorted_periods[i - 1]} -> {sorted_periods[i]}')

    holdings = {}
    for spec in REGION_SPECS:
        t5_name = spec['tic_table5_name']
        row = next((s.split('\t') for s in lines if s.startswith(t5_name + '\t')), None)
        if not row or len(row) < len(periods) + 1:
            raise ValueError(f'TIC Table 5 row missing for {t5_name}')
        vals = {}
        for idx, p in enumerate(periods, start=1):
            v = dec(row[idx]) * Decimal('10')  # Billions USD -> 亿美元
            if v < 0 or v > Decimal('2000000'):
                raise ValueError(f'TIC Table 5 range guard failed for {t5_name} {p}: {v}')
            vals[p] = v
        holdings[spec['key']] = vals

    if '2026-09' in sorted_periods:
        for k, expected in ANCHOR_2026_09_YI_USD.items():
            actual = holdings[k]['2026-09']
            if actual != expected:
                raise ValueError(f'Anchor mismatch on 2026-09 {k}: got {actual}, expected {expected}')

    return sorted_periods, holdings


def parse_table1_treasury(raw: bytes, required_periods: list[str]) -> dict[str, dict[str, dict[str, Decimal | int]]]:
    text = raw.decode('utf-8-sig')
    lines = text.splitlines()
    if 'Millions of dollars' not in text[:900] or 'Table 1' not in text[:150]:
        raise ValueError('TIC Table 1 unit or header schema changed')
    start = next((i for i, s in enumerate(lines) if s.startswith('country\tcountry_code\tdate\t')), None)
    if start is None:
        raise ValueError('TIC Table 1 machine-readable header missing')

    req_set = set(required_periods)
    reader = csv.DictReader(io.StringIO('\n'.join(lines[start:])), delimiter='\t')
    by_code_rows: dict[str, list[tuple[int, dict]]] = {}
    for offset, r in enumerate(reader, start=start + 2):
        cc = (r.get('country_code') or '').strip()
        dt = (r.get('date') or '').strip()
        if cc and dt in req_set:
            by_code_rows.setdefault(cc, []).append((offset, r))

    result: dict[str, dict[str, dict[str, Decimal | int]]] = {}
    for spec in REGION_SPECS:
        key = spec['key']
        code = spec['tic_table1_code']
        candidates = by_code_rows.get(code, [])
        if key == 'world':
            candidates = [(ln, r) for ln, r in candidates if (r.get('country') or '').strip().lower() == 'grand total']
        per_month = {}
        for ln, r in candidates:
            dt = period_ok(r['date'])
            t_net = dec(r['for_lt_treas_net']) / Decimal('100')  # Millions USD -> 亿美元
            t_pos = dec(r['for_lt_treas_pos']) / Decimal('100')
            t_val = dec(r['for_lt_treas_valchg']) / Decimal('100')
            lt_total_net = dec(r['for_lt_total_net']) / Decimal('100')
            if abs(t_net) > Decimal('500000'):
                raise ValueError(f'TIC Table 1 range guard failed on {key} {dt}: {t_net}')
            per_month[dt] = {
                't_ust': t_net,
                't1_lt_treas_pos': t_pos,
                't1_lt_treas_valchg': t_val,
                't1_lt_total_net': lt_total_net,
                'source_line': ln,
            }
        missing = [p for p in required_periods if p not in per_month]
        if missing:
            raise ValueError(f'TIC Table 1 missing periods for {key} ({code}): {missing}')
        result[key] = per_month
    return result


def parse_yield_curve_year(raw: bytes) -> dict[str, dict]:
    text = raw.decode('utf-8-sig')
    reader = csv.DictReader(io.StringIO(text))
    req_cols = ('Date', '5 Yr', '7 Yr', '10 Yr')
    if not reader.fieldnames or not all(c in reader.fieldnames for c in req_cols):
        raise ValueError(f'US Treasury yield CSV missing required columns: {reader.fieldnames}')
    by_ym: dict[str, dict] = {}
    for r in reader:
        if not (r.get('Date') or '').strip():
            continue
        iso = us_date_to_iso(r['Date'])
        y5 = dec(r['5 Yr'])
        y7 = dec(r['7 Yr'])
        y10 = dec(r['10 Yr'])
        for v in (y5, y7, y10):
            if not (Decimal('-2') <= v <= Decimal('25')):
                raise ValueError(f'US Treasury yield range guard failed on {iso}: {v}')
        y_mid = (y5 + y10) / Decimal('2')
        ym = iso[:7]
        if ym not in by_ym or iso > by_ym[ym]['quote_date']:
            by_ym[ym] = {
                'period': ym,
                'quote_date': iso,
                'y5': y5,
                'y7': y7,
                'y10': y10,
                'y_mid': y_mid,
            }
    if not by_ym:
        raise ValueError('US Treasury yield CSV parsed zero observations')
    return by_ym


def build_dataset(prefer_local_t1: bool = False) -> dict:
    generated_at = utcnow()

    raw_t5 = fetch_raw_url(TIC_TABLE5_URL)
    sha_t5 = hashlib.sha256(raw_t5).hexdigest()
    all_periods, t5_holdings = parse_table5_all(raw_t5)

    # Keep the latest >=12 monthly changes (all_periods has 13 months: 2025-09 .. 2026-09)
    base_period = all_periods[0]
    change_periods = all_periods[1:]
    if len(change_periods) < 12:
        raise ValueError(f'Need at least 12 monthly changes, got {len(change_periods)}')

    raw_t1, t1_channel = load_table1_raw(prefer_local=prefer_local_t1)
    sha_t1 = hashlib.sha256(raw_t1).hexdigest()
    t1_tx = parse_table1_treasury(raw_t1, change_periods)

    needed_years = sorted({int(p[:4]) for p in all_periods})
    yield_sources = {}
    month_end_yields: dict[str, dict] = {}
    for yr in needed_years:
        y_url = us_yield_url(yr)
        y_raw = fetch_raw_url(y_url)
        y_sha = hashlib.sha256(y_raw).hexdigest()
        parsed_yr = parse_yield_curve_year(y_raw)
        month_end_yields.update(parsed_yr)
        yield_sources[f'us_treasury_yield_{yr}'] = {
            'id': f'us_treasury_yield_{yr}',
            'name': f'美国财政部 {yr} 年每日国债平价收益率曲线（CMT）',
            'url': y_url,
            'sha256': y_sha,
            'bytes': len(y_raw),
            'retrieved_at': generated_at,
            'raw_unit': '% (par yield)',
            'conversion': '取每月最后交易日 (5 Yr + 10 Yr) / 2 为中端组合基准收益率 y_t，同步保留 7 Yr 对照',
            'status': 'ok',
        }

    missing_yield_months = [p for p in all_periods if p not in month_end_yields]
    if missing_yield_months:
        raise ValueError(f'Missing month-end Treasury yields for periods: {missing_yield_months}')

    yield_series_out = []
    for idx, p in enumerate(all_periods):
        cur_y = month_end_yields[p]
        if idx == 0:
            dy_pct = None
            dy_bp = None
        else:
            prev_y = month_end_yields[all_periods[idx - 1]]
            dy_dec = cur_y['y_mid'] - prev_y['y_mid']
            dy_pct = float(dy_dec)
            dy_bp = float(dy_dec * Decimal('100'))
        yield_series_out.append({
            'period': p,
            'quote_date': cur_y['quote_date'],
            'y5': float(cur_y['y5']),
            'y7': float(cur_y['y7']),
            'y10': float(cur_y['y10']),
            'y_mid': float(cur_y['y_mid']),
            'dy_pct': dy_pct,
            'dy_bp': dy_bp,
        })

    regions_out = {}
    for spec in REGION_SPECS:
        key = spec['key']
        series_rows = []
        for idx in range(1, len(all_periods)):
            p_prev = all_periods[idx - 1]
            p_curr = all_periods[idx]
            h_prev = t5_holdings[key][p_prev]
            h_curr = t5_holdings[key][p_curr]
            dh = h_curr - h_prev
            tx = t1_tx[key][p_curr]
            y0 = month_end_yields[p_prev]
            y1 = month_end_yields[p_curr]
            dy_dec = y1['y_mid'] - y0['y_mid']
            dy_bp_dec = dy_dec * Decimal('100')

            series_rows.append({
                'period': p_curr,
                'prev_period': p_prev,
                'quote_date': y1['quote_date'],
                'prev_quote_date': y0['quote_date'],
                'h_prev': float(h_prev),
                'h_curr': float(h_curr),
                'dh': float(dh),
                't_ust': float(tx['t_ust']),
                'y_prev': float(y0['y_mid']),
                'y_curr': float(y1['y_mid']),
                'dy_pct': float(dy_dec),
                'dy_bp': float(dy_bp_dec),
                'y5_curr': float(y1['y5']),
                'y7_curr': float(y1['y7']),
                'y10_curr': float(y1['y10']),
                't1_lt_treas_pos': float(tx['t1_lt_treas_pos']),
                't1_lt_treas_valchg': float(tx['t1_lt_treas_valchg']),
                't1_lt_total_net': float(tx['t1_lt_total_net']),
                't1_source_line': tx['source_line'],
            })

        regions_out[key] = {
            'key': key,
            'kind': 'region',
            'name': spec['name'],
            'short_name': spec['short_name'],
            'full_name': spec['full_name'],
            'tic_table5_name': spec['tic_table5_name'],
            'tic_table1_code': spec['tic_table1_code'],
            'role': spec['role'],
            'base_holding': {
                'period': base_period,
                'h': float(t5_holdings[key][base_period]),
            },
            'latest_holding': {
                'period': all_periods[-1],
                'h': float(t5_holdings[key][all_periods[-1]]),
            },
            'series': series_rows,
        }

    baskets_out = {}
    for bspec in BASKET_SPECS:
        bkey = bspec['key']
        members = bspec['members']
        b_series = []
        for idx in range(1, len(all_periods)):
            p_prev = all_periods[idx - 1]
            p_curr = all_periods[idx]
            h_prev = sum((t5_holdings[m][p_prev] for m in members), Decimal('0'))
            h_curr = sum((t5_holdings[m][p_curr] for m in members), Decimal('0'))
            dh = h_curr - h_prev
            t_ust = sum((t1_tx[m][p_curr]['t_ust'] for m in members), Decimal('0'))
            t1_pos = sum((t1_tx[m][p_curr]['t1_lt_treas_pos'] for m in members), Decimal('0'))
            t1_val = sum((t1_tx[m][p_curr]['t1_lt_treas_valchg'] for m in members), Decimal('0'))
            t1_tot = sum((t1_tx[m][p_curr]['t1_lt_total_net'] for m in members), Decimal('0'))
            y0 = month_end_yields[p_prev]
            y1 = month_end_yields[p_curr]
            dy_dec = y1['y_mid'] - y0['y_mid']
            dy_bp_dec = dy_dec * Decimal('100')

            b_series.append({
                'period': p_curr,
                'prev_period': p_prev,
                'quote_date': y1['quote_date'],
                'prev_quote_date': y0['quote_date'],
                'h_prev': float(h_prev),
                'h_curr': float(h_curr),
                'dh': float(dh),
                't_ust': float(t_ust),
                'y_prev': float(y0['y_mid']),
                'y_curr': float(y1['y_mid']),
                'dy_pct': float(dy_dec),
                'dy_bp': float(dy_bp_dec),
                'y5_curr': float(y1['y5']),
                'y7_curr': float(y1['y7']),
                'y10_curr': float(y1['y10']),
                't1_lt_treas_pos': float(t1_pos),
                't1_lt_treas_valchg': float(t1_val),
                't1_lt_total_net': float(t1_tot),
            })

        base_h = sum((t5_holdings[m][base_period] for m in members), Decimal('0'))
        latest_h = sum((t5_holdings[m][all_periods[-1]] for m in members), Decimal('0'))
        baskets_out[bkey] = {
            'key': bkey,
            'kind': 'basket',
            'name': bspec['name'],
            'short_name': bspec['short_name'],
            'members': members,
            'role': bspec['role'],
            'base_holding': {
                'period': base_period,
                'h': float(base_h),
            },
            'latest_holding': {
                'period': all_periods[-1],
                'h': float(latest_h),
            },
            'series': b_series,
        }

    sources = {
        'tic_table5': {
            'id': 'tic_table5',
            'name': '美国财政部 TIC 表 5（Major Foreign Holders of Treasury Securities）',
            'url': TIC_TABLE5_URL,
            'sha256': sha_t5,
            'bytes': len(raw_t5),
            'retrieved_at': generated_at,
            'raw_unit': 'Billions of dollars',
            'conversion': '* 10 -> 亿美元（月末全口径美国国债名义存量 H_{i,t}，含长期附息国债与短期国库券）',
            'status': 'ok',
        },
        'tic_table1': {
            'id': 'tic_table1',
            'name': '美国财政部 TIC 表 1（U.S. Transactions with Foreigners in Long-Term Securities）',
            'url': TIC_TABLE1_URL,
            'sha256': sha_t1,
            'bytes': len(raw_t1),
            'retrieved_at': generated_at,
            'retrieval_channel': t1_channel,
            'local_archive_gz': f'site/data/sources/{LOCAL_T1_SHA256}.gz',
            'raw_unit': 'Millions of dollars',
            'conversion': '/ 100 -> 亿美元（for_lt_treas_net 为长期美国国债 Bonds & Notes 月度净买卖 T^{UST}_{i,t}，不含短期 T-Bills）',
            'status': 'ok',
        },
        **yield_sources,
    }

    return {
        'schema_version': 1,
        'generated_at': generated_at,
        'unit': '亿美元',
        'yield_unit': '%',
        'yield_change_unit': 'bp',
        'default_duration': DEFAULT_DURATION,
        'duration_config': {
            'min': 3.0,
            'max': 7.0,
            'step': 0.2,
            'default': DEFAULT_DURATION,
            'sensitivity_band': [3.5, 6.5],
        },
        'default_view': {
            'primary_key': 'cnhk_belu',
            'compare_key': 'cnhk',
            'focus_period': all_periods[-1],
        },
        'window': {
            'base_period': base_period,
            'start_period': change_periods[0],
            'end_period': change_periods[-1],
            'months': len(change_periods),
            'periods': change_periods,
            'holding_periods': all_periods,
        },
        'sources': sources,
        'yield_benchmark': {
            'id': 'ust_5y_10y_mid',
            'name': '美国财政部每日国债平价收益率曲线 5Y 与 10Y 均值（月末最后交易日）',
            'formula': 'y_t = (CMT_5Y_t + CMT_10Y_t) / 2',
            'valuation_formula': 'V_{i,t}(D) = -D * ((y_t - y_{t-1}) / 100) * H_{i,t-1}',
            'residual_formula': 'R_{i,t}(D) = ΔH_{i,t} - T^{UST}_{i,t} - V_{i,t}(D)',
            'accounting_identity': 'ΔH_{i,t} ≡ T^{UST}_{i,t} + V_{i,t}(D) + R_{i,t}(D)',
            'month_end_series': yield_series_out,
        },
        'regions': regions_out,
        'baskets': baskets_out,
        'academic_boundary': {
            'summary': (
                '估值剥离残差 R_{i,t}(D) = ΔH_{i,t} - T^{UST}_{i,t} - V_{i,t}(D) 同时混合了三项统计与定价成分：'
                '① 短期国库券（T-Bills）净买入/到期兑付（表 5 存量含 T-Bills，表 1 净交易仅含长期附息债 T-Bonds & Notes）；'
                '② 辖区真实持仓久期结构、收益率曲线扭曲及凸性对线性久期重估 V_{i,t}(D) 的偏离；'
                '③ 跨国托管机构间的证券转托管与年度基准调查（SLT）修订。'
            ),
            'attribution_rule': (
                '比利时（Euroclear）、卢森堡（Clearstream）、英国（伦敦）与开曼群岛承载全球多国官方储备、主权财富基金及离岸对冲基金头寸。'
                '残差 R_{i,t}(D) 与广义托管篮子的镜像收敛仅构成“托管重分配与短债轮动异动线索”，严禁直接指认为单一主权或官方账户的净买卖或转托管金额。'
            ),
        },
    }


def atomic_write_json(path: Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix('.json.tmp')
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2, allow_nan=False) + '\n', encoding='utf-8')
    os.replace(tmp, path)


def main() -> None:
    ap = argparse.ArgumentParser(description='Build TIC Table 5/1 custody valuation-stripped residual JSON')
    ap.add_argument('--out', type=Path, default=DEFAULT_OUT, help='Output JSON path')
    ap.add_argument('--prefer-local-t1', action='store_true', help='Use local verified gzip TIC Table 1 first')
    args = ap.parse_args()

    dataset = build_dataset(prefer_local_t1=args.prefer_local_t1)
    atomic_write_json(args.out, dataset)
    print(json.dumps({
        'output': str(args.out),
        'window': f"{dataset['window']['start_period']}..{dataset['window']['end_period']} ({dataset['window']['months']}m)",
        'regions': list(dataset['regions'].keys()),
        'baskets': list(dataset['baskets'].keys()),
        'sources_sha256': {k: v['sha256'] for k, v in dataset['sources'].items()},
    }, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()

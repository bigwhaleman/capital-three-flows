#!/usr/bin/env python3
"""Standalone evidence ledger. Default: strictly offline replay. Python 3.9+, stdlib."""
import argparse, csv, gzip, hashlib, io, json, re, sys
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'data'
MANIFEST = DATA / 'ledger-sources.json'
OUTPUT = DATA / 'evidence-ledger.json'
CODES = {'99990':'Of Which: Foreign Official','99991':'Of Which: Foreign Non-Official','99996':'Grand Total'}
KINDS = {'total':'total','treasury':'treas','agency':'agcy','corporate':'corp','equity':'eqty'}
ACCTS = {'A_NFA_T':'asset_acquisition','L_NIL_T':'liability_incurrence','NNAFANIL_T':'assets_minus_liabilities'}
MON = r'(?:19|20)\d\d-(?:0[1-9]|1[0-2])'
QTR = r'(?:19|20)\d\d-Q[1-4]'
ARCHIVE_IDS = {'cn_foreign_equity_acquisition','cn_foreign_debt_acquisition','cn_foreign_portfolio_acquisition','cn_outbound_portfolio_acquisition','cn_net_portfolio_inflow_derived','cn_nonbank_crossborder_receipts_net'}
US_ARCHIVE_IDS = {'us_tic_total','us_nonresident_longterm_purchases'}
ALLOWED = {'ticdata.treasury.gov','api.imf.org','www.cet.com.cn','www.news.cn','www.safe.gov.cn'}
LIMIT = 10_000_000

def guard(ok, err):
    if not ok: raise ValueError(err)

def stamp(): return datetime.now(timezone.utc).isoformat(timespec='seconds')
def sha(b): return hashlib.sha256(b).hexdigest()
def packed(x): return (json.dumps(x, ensure_ascii=False, sort_keys=True, indent=2, allow_nan=False)+'\n').encode()
def write(path, b):
    if path.exists() and path.read_bytes()==b: return
    tmp=path.with_suffix(path.suffix+'.new')
    tmp.write_bytes(b); tmp.replace(path)
def jload(path): return json.loads(path.read_bytes())
def read_snapshot(s):
    guard(re.fullmatch(r'[a-f0-9]{64}',s['sha256']), 'invalid snapshot digest')
    b=gzip.decompress((DATA/'sources'/(s['sha256']+'.gz')).read_bytes())
    guard(sha(b)==s['sha256'],'snapshot hash mismatch')
    return b
def save_snapshot(b):
    h=sha(b); dest=DATA/'sources'/(h+'.gz')
    if not dest.exists(): write(dest,gzip.compress(b,mtime=0))
    guard(sha(gzip.decompress(dest.read_bytes()))==h,'corrupt content-addressed object')
    return h
def usd100m(d):
    return float((Decimal(d)/Decimal('1e8')).quantize(Decimal('.00000001'),rounding=ROUND_HALF_UP))
def unique(d,k,v): guard(k not in d,'duplicate observation '+str(k)); d[k]=v
def dates_are_contiguous(periods, quarterly):
    seq=[int(p[:4])*(4 if quarterly else 12)+int(p[-1:] if quarterly else p[5:]) for p in periods]
    guard(all(b-a==1 for a,b in zip(seq,seq[1:])),'noncontiguous source periods')
def tic(b):
    lines=b.decode('utf-8-sig').splitlines()
    guard(lines[0].strip()=='Table 1: U.S. Long-Term Securities Held by Foreign Residents' and any(x.strip()=='Millions of dollars' for x in lines[:8]), 'TIC title/unit changed')
    hdr=next(i for i,x in enumerate(lines[:20]) if x.startswith('country\tcountry_code\tdate\t'))
    keys=lines[hdr].split('\t')
    guard(len(keys)==len(set(keys)) and all(f'for_lt_{tag}_{col}' in keys for tag in KINDS.values() for col in ('pos','net')), 'TIC columns changed')
    db={}; seen=set(); unavailable=[]
    for lineno,line in enumerate(lines[hdr+1:],hdr+2):
        a=line.split('\t')
        if len(a)<2 or a[1] not in CODES: continue
        name,code,p=a[:3]
        guard(len(a)==len(keys) and name==CODES[code] and re.fullmatch(MON,p),'TIC row signature '+str(lineno))
        guard((code,p) not in seen,'duplicate TIC actor/month'); seen.add((code,p))
        r=dict(zip(keys,a))
        n=[r[f'for_lt_{tag}_net'] for tag in KINDS.values()]
        if all(x=='n.a.' for x in n) and p<'2023-02': unavailable.append((code,p)); continue
        vals={}
        for dst,col in [('net','net'),('holdings','pos')]:
            v={k:r[f'for_lt_{tag}_{col}'] for k,tag in KINDS.items()}
            guard(all(re.fullmatch(r'-?\d+',x) for x in v.values()), 'missing/non-integer TIC '+p+'/'+code)
            nums={k:int(x) for k,x in v.items()}
            guard(dst!='holdings' or min(nums.values())>=0,'negative holdings')
            # The monthly transaction totals in the source must reconcile; holdings can be rounded.
            guard(abs(nums['total']-sum(x for k,x in nums.items() if k!='total'))<=(0 if dst=='net' else 2),'TIC components '+p+'/'+code)
            vals[dst]={k:x/100 for k,x in nums.items()}
        vals['line']=lineno
        db.setdefault(p,{})[code]=vals
    guard(db,'empty TIC')
    periods=sorted(db)
    dates_are_contiguous(periods,False)
    for p,m in db.items():
        guard(set(m)==set(CODES), 'missing TIC actor '+p)
        for k in KINDS:
            def field(c): return round(100*m[c]['net'][k])
            guard(field('99990')+field('99991')==field('99996'), 'TIC actor identity '+p+'/'+k)
    return {'source_id':'tic','latest_period':periods[-1], 'frequency':'month','unit':'亿美元',
            'months':[{'period':p,'actors':db[p]} for p in periods],
            'excluded_pre_2023_02_na_actor_months':len(unavailable)}

def imf(b):
    rows=csv.DictReader(io.StringIO(b.decode('utf-8-sig')))
    need={'DATAFLOW','COUNTRY','BOP_ACCOUNTING_ENTRY','INDICATOR','UNIT','FREQUENCY','TIME_PERIOD','OBS_VALUE'}
    guard(need<=set(rows.fieldnames or []) and len(rows.fieldnames)==len(set(rows.fieldnames)),'SDMX columns changed')
    db={}
    for r in rows:
        c=r['BOP_ACCOUNTING_ENTRY']; p=r['TIME_PERIOD']
        guard(c in ACCTS and r['COUNTRY']=='CHN' and r['INDICATOR']=='P_F' and r['UNIT']=='USD' and r['FREQUENCY']=='Q' and re.fullmatch(r'IMF.STA:BOP\([0-9.]+\)',r['DATAFLOW']) and re.fullmatch(QTR,p),'not a requested quarterly China BOP observation')
        guard(not r.get('STATUS') or r['STATUS'] in ('A','P'), 'unsupported observation status')
        v=Decimal(r['OBS_VALUE'])
        guard(v.is_finite() and abs(v)<Decimal('1e15'),'invalid USD observation')
        unique(db.setdefault(p,{}),c,(v,rows.line_num))
    periods=sorted(db); guard(periods,'empty BOP'); dates_are_contiguous(periods,True)
    out=[]
    for p in periods:
        m=db[p]; guard(set(m)==set(ACCTS),'missing quarterly BOP entry '+p)
        a,l,n=[m[k][0] for k in ACCTS]
        guard(abs(a-l-n)<=Decimal('0.02'), 'IMF net differs from components in USD: '+p)
        out.append({'period':p,'asset_acquisition':usd100m(a),'liability_incurrence':usd100m(l),
                    'net_inflow':usd100m(l-a),'source_lines':{ACCTS[k]:v[1] for k,v in m.items()}})
    return {'source_id':'imf','frequency':'quarter','latest_period':periods[-1],'unit':'亿美元','quarters':out}

class Visible(HTMLParser):
    def __init__(self): super().__init__(convert_charrefs=True); self.out=[]; self.depth=0
    def handle_starttag(self,t,attrs):
        if t in ('script','style','noscript'): self.depth+=1
    def handle_endtag(self,t):
        if t in ('script','style','noscript'): self.depth=max(0,self.depth-1)
    def handle_data(self,s):
        if not self.depth: self.out.append(s)
def excerpt(b,s):
    h=Visible(); h.feed(b.decode('utf-8-sig'))
    txt=''.join(''.join(h.out).split())
    year,month=s['period'].split('-')
    if s['kind']=='bank_quote':
        guard(s['publication_date'] in txt and '国家外汇管理局' in txt and '李斌' in txt and '非银行部门' in txt, 'speaker/date/scope not identified')
        pat=rf'{int(month)}月跨境资金净(流入|流出)([0-9]+)亿美元'
    else:
        pat=rf'{year}年{int(month)}月[，,]银行代客涉外收入([0-9]+)亿美元[，,]对外付款([0-9]+)亿美元'
    matches=set(re.findall(pat,txt)); guard(len(matches)==1,'missing/ambiguous monthly USD evidence; no cumulative values accepted')
    return re.search(pat,txt).group().encode()

def bank_fields(b,s):
    text=b.decode()
    y,m=s['period'].split('-')
    if s['kind']=='bank_quote':
        a=re.fullmatch(rf'{int(m)}月跨境资金净(流入|流出)(\d+)亿美元',text)
        guard(a,'invalid quote'); return int(a[2])*(1 if a[1]=='流入' else -1)
    a=re.fullmatch(rf'{y}年{int(m)}月[，,]银行代客涉外收入(\d+)亿美元[，,]对外付款(\d+)亿美元',text)
    guard(a,'invalid bank evidence'); return int(a[1]),int(a[2])

def archive(b, ids=ARCHIVE_IDS):
    a=json.loads(b)
    guard(a['type']=='historical_research_archive' and a['automatically_updated'] is False, 'wrong archive')
    rows=[r for r in a['rows'] if r['indicator'] in ids]
    guard(len(rows)==len(ids) and {r['indicator'] for r in rows}==ids,'missing/duplicate archive indicators')
    for r in rows:
        guard(r['unit']=='亿美元' and urlparse(r['source_url']).hostname in ('www.safe.gov.cn','home.treasury.gov') and datetime.fromisoformat(r['retrieved_beijing']).tzinfo, 'archive provenance')
    return {'source_id':'archive','original_last_verified':a['last_verified'],'rows':rows}

def build(man):
    src=man['sources']
    us=tic(read_snapshot(src['tic'])); bop=imf(read_snapshot(src['imf'])); ab=read_snapshot(src['archive']); old=archive(ab); old['source_map']={'safe_h1':'safe-h1','safe_sep':'safe-sep'}
    us['archive']=archive(ab,US_ARCHIVE_IDS)
    banks=[]
    for p,g in sorted(man['bank_periods'].items()):
        pr=src[g['primary']]; primary_has=bool(pr.get('sha256'))
        if primary_has:
            used=[g['primary']]; a,l=bank_fields(read_snapshot(pr),pr); level='safe_primary'
        elif g.get('split') and g.get('quote') and all(src[g[z]].get('sha256') for z in ('split','quote')):
            used=[g['split'],g['quote']]; split,quote=(src[k] for k in used)
            a,l=bank_fields(read_snapshot(split),split)
            guard(a-l==bank_fields(read_snapshot(quote),quote),'press breakdown vs SAFE spokesperson net mismatch')
            level='attributed_reprint_plus_spokesperson'
        else: continue  # failed requests do not create observations
        banks.append({'period':p,'receipts':a,'payments':l,'net_receipts':a-l,'source_ids':used,'primary_source_id':g['primary'],'evidence_level':level})
    return {'schema_version':1,'auto_refresh':False,'US':us,'CN':{'portfolio':bop,'bank':{'frequency':'month','unit':'亿美元','latest_period':banks[-1]['period'] if banks else None,'months':banks},'archive':old},'sources':src}

def fetch(s):
    u=s['url']; assert_url(u)
    req=Request(u,headers={'Accept':'application/vnd.sdmx.data+csv;version=2.0.0;labels=both' if s['kind']=='imf' else '*/*','User-Agent':'ThreeFlows-Research-Ledger/1.0'})
    with urlopen(req,timeout=25) as r:
        assert_url(r.geturl()); guard(r.geturl().split('?')[0]==u.split('?')[0],'unexpected redirect')
        b=r.read(LIMIT+1)
        guard(0<len(b)<=LIMIT,'invalid response size'); return b
def assert_url(u):
    p=urlparse(u); guard(p.scheme=='https' and p.hostname in ALLOWED and not p.username and not p.password and p.port in (None,443),'non-public-source URL')
def validate_new(k,s,b):
    kind=s['kind']
    if kind in ('tic','imf'):
        obj=(tic if kind=='tic' else imf)(b)
        if s.get('sha256'):
            prev=(tic if kind=='tic' else imf)(read_snapshot(s))
            key='months' if kind=='tic' else 'quarters'
            guard({r['period'] for r in prev[key]}<={r['period'] for r in obj[key]},'response omits previously published periods')
        return b
    guard(kind in ('bank_primary','bank_reprint','bank_quote'),'unsupported source')
    x=excerpt(b,s); bank_fields(x,s); return x
def refresh(sources, ids):
    errors=[]
    for k in ids:
        s=sources[k]; s['last_attempt_at']=stamp()
        try:
            b=fetch(s); x=validate_new(k,s,b); h=save_snapshot(x)
            s.update(sha256=h,body_sha256=sha(b),last_success_at=stamp(),status='ok',error=None)
            print(k,s['status'],h[:12])
        except Exception as e:
            s.update(status='failed',error=str(e)[:220]); errors.append(k)
            print(k, 'FAILED; retained prior snapshot, if any:', s['error'],file=sys.stderr)
    return errors
def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--refresh',choices=['tic','imf','bank','all'],help='explicit network attempt; bank checks the configured newest release only')
    ap.add_argument('--bank',nargs=2,metavar=('YYYY-MM','SAFE_HTTPS_RELEASE'),help='add/check an exact official publication for a new month')
    ap.add_argument('--check',action='store_true',help='offline byte-for-byte reproduction check; no writes')
    args=ap.parse_args(); guard(not(args.check and (args.bank or args.refresh)) and not(args.bank and args.refresh),'choose a single mode')
    man=jload(MANIFEST); errs=[]; ids=[]
    if args.bank:
        p,u=args.bank; guard(re.fullmatch(MON,p) and urlparse(u).hostname=='www.safe.gov.cn','expected YYYY-MM and SAFE URL'); assert_url(u)
        k='bank-'+p; rec=man['sources'].get(k)
        if rec: guard(rec['url']==u,'pinned URL differs; review it manually')
        else: man['sources'][k]={'name':'外汇局月度发布','kind':'bank_primary','url':u,'period':p,'status':'unverified'}
        man['bank_periods'].setdefault(p,{'primary':k}); ids=[k]
    if args.refresh:
        if args.refresh in ('tic','all'): ids.append('tic')
        if args.refresh in ('imf','all'): ids.append('imf')
        if args.refresh in ('bank','all'):
            ids.extend(man['bank_periods'][max(man['bank_periods'])].values())
    if ids: errs=refresh(man['sources'],ids)
    result=packed(build(man))
    if args.check: guard(result==OUTPUT.read_bytes(),'ledger differs from verified replay')
    else:
        if ids: write(MANIFEST,packed(man))
        write(OUTPUT,result)
    print('SHA-256',sha(result)); return 2 if errs else 0
if __name__=='__main__': sys.exit(main())

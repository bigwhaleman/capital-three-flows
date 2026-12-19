#!/usr/bin/env python3
"""Create a hash-bound TIC table 1 supplement from the official TSV, in USD 100 million."""
import csv, hashlib, io, json, sys
from decimal import Decimal
from pathlib import Path
def build(raw):
 lines=raw.decode('utf-8-sig').splitlines()
 if 'Table 1' not in lines[0] or not any('Millions of dollars' in s for s in lines[:12]): raise ValueError('Unexpected table/units')
 i=next(i for i,x in enumerate(lines) if x.startswith('country\tcountry_code\tdate\t'))
 groups={'99996':'total','99990':'official','99991':'nonofficial'}
 out={}
 for row in csv.DictReader(io.StringIO('\n'.join(lines[i:])),delimiter='\t'):
  who=groups.get(row.get('country_code'))
  if not who:continue
  p=row['date']; record=out.setdefault(p,{})
  if who in record: raise ValueError('Duplicate sector/period')
  try: record[who]=float(Decimal(row['for_lt_total_net'])/100)
  except ArithmeticError: record[who]=None
 good=[]
 for p,x in sorted(out.items()):
  if not all(isinstance(x.get(k),(float,int)) for k in groups.values()):continue
  # Upstream may round in millions. Reject material mismatch.
  if abs(x['official']+x['nonofficial']-x['total'])>0.021:continue
  good.append(dict(period=p,**x))
 if not good or good[-1]['period']!=max(out):raise ValueError('Incomplete latest sector row')
 return dict(source='https://ticdata.treasury.gov/Publish/slt_table1.txt',source_sha256=hashlib.sha256(raw).hexdigest(),units='亿美元/月',history=good[-36:])
if __name__=='__main__':
 raw=Path(sys.argv[1]).read_bytes()
 Path(sys.argv[2]).write_text(json.dumps(build(raw),ensure_ascii=False,indent=2)+'\n')

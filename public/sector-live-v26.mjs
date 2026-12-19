import {TIC} from './signals-v26.mjs';
// Only use rows from exactly the official file used for this snapshot; never splice revisions.
export function extractSectorRows(text) {
 const lines=text.split(/\r?\n/);if(!lines[0]?.includes('Table 1')||!lines.slice(0,12).some(s=>s.includes('Millions of dollars')))throw Error('unexpected table/units');
 const i=lines.findIndex(l=>l.startsWith('country\tcountry_code\tdate\t')),head=lines[i]?.split('\t')||[];
 const [c,d,v]=['country_code','date','for_lt_total_net'].map(k=>head.indexOf(k));if(Math.min(c,d,v)<0)throw Error('schema');
 const keys={'99990':'official','99991':'nonofficial','99996':'total'},rows=new Map();
 for(const l of lines.slice(i+1)){const a=l.split('\t'),key=keys[a[c]],p=a[d];if(!key||!/^\d{4}-\d\d$/.test(p)||!/^[-+]?\d+(\.\d+)?$/.test(a[v]?.trim()||''))continue;
  const row=rows.get(p)||{period:p};if(key in row)throw Error('duplicate');row[key]=Number(a[v])/100;rows.set(p,row);}
 return [...rows.values()].filter(r=>[r.total,r.official,r.nonofficial].every(Number.isFinite)&&Math.abs(r.total-r.official-r.nonofficial)<.021).sort((a,b)=>a.period.localeCompare(b.period)).slice(-36);
}
const known=new Map();
export async function alignSector(o,bundled) {
 const t=o?.sources?.tic_transactions,h=t?.sha256;
 if(t?.status!=='ok'||!/^[a-f0-9]{64}$/.test(h||''))return null;
 if(bundled?.source_sha256===h)return bundled;if(known.has(h))return known.get(h);
 const r=await fetch(TIC,{credentials:'omit',cache:'no-cache',signal:AbortSignal.timeout(3500)});if(!r.ok)throw Error('source unavailable');
 const b=await r.arrayBuffer();if(b.byteLength>10e6)throw Error('source size');
 const checksum=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),v=>v.toString(16).padStart(2,'0')).join('');
 if(checksum!==h)throw Error('source revision mismatch');
 const history=extractSectorRows(new TextDecoder().decode(b));
 if(history.at(-1)?.period!==t.period)throw Error('period');
 const d={source_sha256:h,history,units:'亿美元/月',source:TIC};known.set(h,d);return d;
}

// A pinned link never silently falls back to a different observation set.
const ROOT=new URL('./',import.meta.url);
export const FEED='https://bigwhaleman.github.io/capital-three-flows/data/observations.json';
const REPO='bigwhaleman/capital-three-flows', FALLBACK='data/observations.json';
const stable=s=>/^[0-9a-f]{64}$/.test(s||'');
const hex=buf=>Array.from(new Uint8Array(buf),x=>x.toString(16).padStart(2,'0')).join('');
export async function fetchPack(url,expected=null,timeout=7500){
 const r=await fetch(url,{cache:'no-store',signal:AbortSignal.timeout(timeout),credentials:'omit'});
 if(!r.ok)throw Error('快照读取失败'); const b=await r.arrayBuffer();
 if(b.byteLength>4e6)throw Error('快照超限');
 const sha=hex(await crypto.subtle.digest('SHA-256',b)); if(expected&&sha!==expected)throw Error('快照指纹不吻合');
 const o=JSON.parse(new TextDecoder().decode(b));
 if(o?.schema_version!==1||!o.sources||!Number.isFinite(Date.parse(o.generated_at)))throw Error('快照格式不符');
 return {o,sha,bytes:b};
}
const gitURL=(commit,path)=>'https://raw.githubusercontent.com/'+REPO+'/'+commit+'/'+path;
export async function fixedPack(u) {
 const s=u.searchParams.get('snapshot');if(s===null)return null;
 if(!stable(s))throw Error('固定快照编号无效');
 try{return {...await fetchPack(new URL('data/vintages/'+s+'.json',ROOT),s),mode:'fixed'};}catch{}
 const rev=u.searchParams.get('revision'),src=u.searchParams.get('tree');
 if(/^[0-9a-f]{40}$/.test(rev||'')&&['public','root'].includes(src)){
  const path=(src==='public'?'public/':'')+'data/observations.json';
  return {...await fetchPack(gitURL(rev,path),s),mode:'fixed',revision:rev,tree:src};
 }
 throw Error('指定快照未归档或校验失败；未替换为今天的数据');
}
export async function installed(){return fetchPack(new URL(FALLBACK,ROOT));}
export async function mirror(){return fetchPack(FEED,null,4600);}
let catalog;
export async function pinURL(pack,input) {
 if(!pack?.sha)throw Error('请等待快照加载');
 const u=new URL(input);u.searchParams.set('snapshot',pack.sha);u.searchParams.delete('revision');u.searchParams.delete('tree');
 if(!catalog)catalog=await fetch(new URL('data/vintages/catalog.json',ROOT),{cache:'no-cache'}).then(r=>r.json()).catch(()=>[]);
 if(catalog.some(x=>x.sha256===pack.sha))return u;
 if(pack.revision){u.searchParams.set('revision',pack.revision);u.searchParams.set('tree',pack.tree);return u;}
 // Upstream UI is not republished here. Only share a remote revision after byte verification.
 for(const [tree,path] of [['public','public/data/observations.json'],['root','data/observations.json']]){
  try{
   const r=await fetch('https://api.github.com/repos/'+REPO+'/commits?path='+encodeURIComponent(path)+'&per_page=2',{signal:AbortSignal.timeout(3000)});if(!r.ok)continue;
   for(const c of await r.json())if(/^[0-9a-f]{40}$/.test(c.sha)){
    try{await fetchPack(gitURL(c.sha,path),pack.sha,3000);u.searchParams.set('revision',c.sha);u.searchParams.set('tree',tree);return u;}catch{}
   }
  }catch{}
 }
 throw Error('此快照尚未存入可验证的公开归档，未复制会漂移的链接。');
}

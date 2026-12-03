/* Shared wire format. A record keeps all concurrent heads until an edit
   observes them. Deletions use the same clocks as edits. */
const MemoReplica = (() => {
  const empty=()=>({format:'memo-studio/1',items:{}});
  const stable=value=>JSON.stringify(value,(_,v)=>v && typeof v==='object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
  const field=/^(?:docs|folders):[A-Za-z0-9_-]{1,160}$/;
  const device=/^[a-f0-9-]{36}$/;
  function check(s) {
    if(s?.format!=='memo-studio/1' || !s.items || typeof s.items!=='object' || Array.isArray(s.items)) throw Error('同期データの形式が違います');
    for(const [key,heads] of Object.entries(s.items)){
      if(!field.test(key)||!Array.isArray(heads)||!heads.length)throw Error('同期レコードが不正です');
      for(const h of heads){
        if(!h || !h.clock || !Object.keys(h.clock).length || !Object.entries(h.clock).every(([k,v])=>device.test(k)&&Number.isSafeInteger(v)&&v>0))throw Error('版情報が不正です');
        if(h.value!==null && (typeof h.value!=='object'||h.value.id!==key.split(':')[1]||(key.startsWith('docs:')&&typeof h.value.text!=='string')))throw Error('メモの形式が違います');
      }
    }
    return s;
  }
  function dominates(a,b){return Object.entries(b).every(([k,v])=>(a[k]||0)>=v);}
  function heads(all){
    const map=new Map();
    for(const h of all){
      const id=stable(h.clock),old=map.get(id);
      if(old && stable(old.value)!==stable(h.value))throw Error('同じ版に異なる内容があります');
      map.set(id,h);
    }
    const list=[...map.values()];
    return list.filter(a=>!list.some(b=>a!==b&&dominates(b.clock,a.clock))).sort((a,b)=>stable(a.clock)<stable(b.clock)?-1:1);
  }
  function merge(a,b){
    check(a);check(b);
    const s=empty();
    for(const k of new Set([...Object.keys(a.items),...Object.keys(b.items)]))s.items[k]=heads([...(a.items[k]||[]),...(b.items[k]||[])]);
    return s;
  }
  function write(s,key,value,actor){
    const clock={};
    for(const h of s.items[key]||[])for(const [k,n] of Object.entries(h.clock))clock[k]=Math.max(clock[k]||0,n);
    clock[actor]=(clock[actor]||0)+1;
    s.items[key]=[{clock,value}];
  }
  function view(data){
    if(!data)return null;
    const {rev,openedAt,...content}=data;
    return content;
  }
  function projected(s,key){const hs=s.items[key];return hs?.filter(h=>h.value!==null).at(-1)?.value??null;}
  return {empty,stable,check,merge,write,view,projected};
})();

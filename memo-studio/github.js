/* Tokens are sent only to the fixed private document repo. A failed private
   repo lookup is never interpreted as permission to initialize a document. */
const MemoGitHub = (() => {
  const repo='https://api.github.com/repos/Gadget-Otaku/memo-studio-data';
  const file=repo+'/contents/workspace.json';
  function encode(text){
    const bytes=new TextEncoder().encode(text);let binary='';
    for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
    return btoa(binary);
  }
  function decode(base64){return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(atob(base64),x=>x.charCodeAt(0)));}
  async function api(token,url,options={}){
    const res=await fetch(url,{...options,redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(35000),headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','Content-Type':'application/json'}});
    if(!res.ok)throw Object.assign(Error('GitHub HTTP '+res.status),{status:res.status});
    return res.json();
  }
  async function verify(token){
    const info=await api(token,repo);
    if(info.private!==true || info.full_name!=='Gadget-Otaku/memo-studio-data')throw Error('非公開のメモ保存先を確認できません');
  }
  async function get(token){
    let fileInfo;
    await verify(token);
    try{fileInfo=await api(token,file+'?ref=main');}
    catch(e){if(e.status===404)return {sha:null,state:MemoReplica.empty()};throw e;}
    if(fileInfo.size>24*1024*1024)throw Error('同期サイズの上限を超えました');
    const blob=fileInfo.encoding==='base64'?fileInfo:await api(token,repo+'/git/blobs/'+fileInfo.sha);
    return {sha:fileInfo.sha,state:MemoReplica.check(JSON.parse(decode(blob.content)))};
  }
  async function put(token,sha,state){
    const payload={message:'Sync Memo Studio workspace',branch:'main',content:encode(MemoReplica.stable(MemoReplica.check(state)))};
    if(sha)payload.sha=sha;
    await api(token,file,{method:'PUT',body:JSON.stringify(payload)});
    const read=await get(token);
    if(MemoReplica.stable(MemoReplica.merge(read.state,state))!==MemoReplica.stable(read.state))throw Error('GitHub保存後に別の更新があります。再同期してください');
    return read;
  }
  return {get,put,verify};
})();

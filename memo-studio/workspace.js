const WorkspaceSync = (() => {
  const R=MemoReplica, actor=crypto.randomUUID();
  let token='',paired=false,extensionPAT=false,connected=false;
  let label='端末に保存',timer,queue=Promise.resolve(),lastHub=null;
  function status(message) {
    if(label===message)return;
    label=message;
    if(App.sbSync)App.renderStatus();
    const node=document.querySelector('[data-sync-status]');
    if(node)node.textContent=message;
  }
  function schedule(delay=220){
    clearTimeout(timer);
    timer=setTimeout(()=>run(false),delay);
  }
  function reconcile(docs,folders,previous,remote,writer,tx){
    const base=structuredClone(previous||R.empty()),local=new Map();
    for(const [store,list] of [['docs',docs],['folders',folders]])for(const v of list)local.set(store+':'+v.id,v);
    for(const key of new Set([...Object.keys(base.items),...local.keys()])){
      const content=R.view(local.get(key));
      if(R.stable(content)!==R.stable(R.projected(base,key))) R.write(base,key,content,writer);
    }
    const state=R.merge(base,remote),events=[];
    for(const [key,heads] of Object.entries(state.items)){
      const [store,id]=key.split(':'),old=local.get(key),value=R.projected(state,key);
      if(R.stable(R.view(old))!==R.stable(value)){
        const table=tx.objectStore(store);
        if(value===null)table.delete(id);
        else table.put(store==='docs'?{...value,rev:(old?.rev||0)+1,openedAt:old?.openedAt||0}:value);
        events.push(store==='folders'?{t:'folders'}:value?{t:'doc',id}:{t:'docs-removed',ids:[id]});
      }
      if(store==='docs' && new Set(heads.map(h=>R.stable(h.value))).size>1){
        for(const h of heads.filter(h=>h.value)){
          tx.objectStore('revisions').put({id:'sync:'+id+':'+R.stable(h.clock),docId:id,
            at:h.value.updatedAt||0,text:h.value.text,title:h.value.title,reason:'端末間の同時編集',size:h.value.text.length});
        }
      }
    }
    if(!previous || R.stable(previous)!==R.stable(state))tx.objectStore('kv').put({k:'workspaceReplica',v:state});
    return {state,events,conflicts:Object.values(state.items).filter(h=>new Set(h.map(v=>R.stable(v.value))).size>1).length};
  }
  async function apply(remote){
    if([...Model.sessions.values()].some(s=>s.dirty||s.saving))throw Error('編集中の変更を端末に保存しています');
    const result=await Store.syncTransaction(remote,actor);
    for(const event of result.events){
      Model.broadcast(event);
      await Model.onBroadcast(event);
    }
    return result;
  }
  async function ext(kind,payload={},timeout=15000){
    const response=await Bridge.request(kind,payload,timeout);
    if(!response.ok)throw Error(response.error||'拡張機能から応答がありません');
    return response.payload;
  }
  async function github(){
    const remote=token?await MemoGitHub.get(token):await ext('repoRead',{},40000);
    const {state,conflicts}=await apply(remote.state);
    if(R.stable(state)!==R.stable(remote.state)){
      const receipt=token?await MemoGitHub.put(token,remote.sha,state):await ext('repoWrite',{sha:remote.sha,state},65000);
      await apply(receipt.state);
    }
    return conflicts;
  }
  async function hub(){
    const delta=await ext('hubRead',{version:lastHub?.version||''});
    if(!delta.unchanged)lastHub=delta;
    if(!lastHub)throw Error('Legion Goの初回読み込みに失敗しました');
    const result=await apply(lastHub.state);
    if(R.stable(result.state)!==R.stable(lastHub.state)){
      lastHub=await ext('hubWrite',{version:lastHub.version,state:result.state});
      await apply(lastHub.state);
    }
    return result.conflicts;
  }
  function run(manual){
    const task=async()=>{
      if(!connected && !token){
        const hi=await Bridge.request('hello',{},1200);
        connected=hi.ok;
        paired=!!hi.payload?.paired;extensionPAT=!!hi.payload?.github;
      }
      if(!manual&&!paired)return;
      if(manual)await Model.flushAll();
      let conflicts=0;
      const noPendingWrite=()=>![...Model.sessions.values()].some(s=>s.saving||s.dirty||s.state==='conflict');
      if(manual && !noPendingWrite())throw Error('編集中の変更を端末に保存してから再試行してください');
      if(paired){
        try{
          conflicts=await hub();
          if(manual){await ext('hubBackup',{},90000);conflicts+=await hub();}
          status(manual?'Legion Go・GitHubに保存しました':'Legion Goと同期済み');
        }catch(error){
          if(!manual||(!token&&!extensionPAT))throw error;
          conflicts+=await github();status('GitHubに保存しました（Legion Goは再接続待ち）');
        }
      }else if(token||extensionPAT){
        conflicts=await github();status('GitHubと同期しました');
      }else{status('端末に保存しました。GitHubとの同期は連携設定から有効にできます');return;}
      if(conflicts)status(label+' · 同時編集の版は履歴に保持しています');
    };
    // Exactly one transport transaction per tab. IndexedDB serializes local
    // writers across tabs. ETags and GitHub blob SHAs guard remote writes.
    async function withRetry(){
      for(let attempt=0; ; attempt++){
        try {return await task();}
        catch(error){
          if(attempt>=2 || !/HTTP (409|412|422)/.test(error.message))throw error;
          await new Promise(resolve=>setTimeout(resolve,200*(attempt+1)));
        }
      }
    }
    queue=queue.then(withRetry,withRetry).catch(e=>{
      status('同期待ち · '+e.message);
    });
    return queue;
  }
  async function connect(){
    const r=await Bridge.request('hello',{},1400);
    connected=r.ok;paired=!!r.payload?.paired;extensionPAT=!!r.payload?.github;
    if(connected){Bridge.status='connected';Bridge.caps=r.payload.caps||[];Bridge.extVersion=r.payload.version;}
    return r;
  }
  function settings(v){
    const state=h('div.note',{'data-sync-status':''},label);
    const field=h('input.inp',{type:'password',autocomplete:'off',placeholder:'GitHub Personal Access Token','aria-label':'GitHubアクセストークン'});
    v.append(h('div.sect',null,h('h3',null,'メモの同期'),state,
      h('p.small',null,'Legion Goへは自動で同期し、Legion Goが1時間ごとにGitHubへ保存します。保存ボタンで今すぐ両方に反映できます。'),
      tbtn('拡張機能の設定を開く',async()=>{const r=await connect();if(r.ok)await ext('settings');else Toast.show('拡張機能をこのブラウザに導入してください');},{small:true}),
      tbtn('接続を確認',async()=>{await connect();status(paired?'Legion Go設定済み':extensionPAT?'GitHub設定済み':'この端末の接続設定が必要です');if(paired)run(false);},{small:true})));
    v.append(h('div.sect',null,h('h3',null,'GitHubと直接同期'),h('p.small',null,'保存先は非公開の Gadget-Otaku/memo-studio-data。Contents の読み書きを許可したトークンを使用します。ここに入力したトークンはこのタブを閉じると消去されます。'),field,
      tbtn('接続して同期',async()=>{const candidate=field.value.trim();field.value='';try{await MemoGitHub.verify(candidate);token=candidate;await github();status('GitHubと同期しました');}catch(e){status('接続できません · '+e.message);}},{kind:'primary'}),
      tbtn('保存・同期',()=>manual(),{small:true}),
      tbtn('タブのトークンを消去',()=>{token='';status('タブのトークンを消去しました');},{small:true})));
  }
  async function manual(){await run(true);Toast.show(label);}
  function init(){
    for(const name of ['saved','docs','folders']){
      Model.on(name,()=>{if(paired)schedule();});
    }
    document.addEventListener('visibilitychange',()=>{
      if(!document.hidden){connect().then(()=>schedule(0));return;}
      if(paired)Model.flushAll().then(()=>run(false)).catch(error=>status('同期待ち · '+error.message));
    });
    window.addEventListener('online',()=>schedule(0));
    async function poll(){try{if(!document.hidden){await connect();if(paired)await run(false);}}finally{setTimeout(poll,3000);}}
    poll();
  }
  return {init,manual,settings,reconcile,shortState:()=>label};
})();

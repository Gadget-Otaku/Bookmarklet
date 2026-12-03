(()=>{
  const link=document.getElementById('studio-favicon');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let timer=0, last=-Infinity;
  const reset=()=>{clearTimeout(timer);link.type='image/svg+xml';link.href='icons/herbarium.svg';};
  function play(){
    if(document.hidden||reduced.matches||performance.now()-last<1100)return;
    last=performance.now();clearTimeout(timer);
    const frames=[0,1,2,3,4,5,6,7,8,9,10,9,8,7,6,5,4,3,2,1,0];
    let i=0;
    function step(){
      if(document.hidden||reduced.matches||i===frames.length){reset();return;}
      link.type='image/png';link.href='icons/flip-'+frames[i++]+'.png';
      timer=setTimeout(step,65);
    }
    step();
  }
  document.addEventListener('visibilitychange',()=>document.hidden?reset():play());
  window.addEventListener('focus',play);window.addEventListener('pagehide',reset);
  reduced.addEventListener('change',()=>{if(reduced.matches)reset();});
  if(!document.hidden)play();
})();

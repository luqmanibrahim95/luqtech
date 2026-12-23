(() => {
  'use strict';
  let status=null, offset=0, busy=false, stopped=false, lastTouch=0, lastCheck=0;
  let panel, message, button, heading;
  const now=()=>Date.now()+offset;
  const warn=()=>status && Math.min(status.idleExpiresAt,status.absoluteExpiresAt)-now()<=status.warningMs;

  function end(){
    if(stopped)return;
    stopped=true;
    document.body.style.visibility='hidden';
    // If a pending checkout return is still in this URL, preserve it through login.
    const q=new URLSearchParams(location.search);
    const portal=new URLSearchParams({session:'expired'});
    if(q.has('checkout') || q.get('page')==='billing')portal.set('returnTo',location.pathname+location.search);
    location.replace('/?'+portal);
  }

  function accept(data){
    if(!data?.sessionMarker || !Number.isFinite(data.serverNow) ||
        !Number.isFinite(data.idleExpiresAt) || !Number.isFinite(data.absoluteExpiresAt))throw Error('Invalid session status');
    if(status && status.sessionMarker!==data.sessionMarker){
      stopped=true;document.body.style.visibility='hidden';location.reload();return;
    }
    status=data;offset=data.serverNow-Date.now();lastCheck=Date.now();
    render();
  }

  async function request(touch=false) {
    if(stopped || busy || !status)return;
    busy=true;
    const controller=new AbortController();
    const abort=setTimeout(()=>controller.abort(),8000);
    button.disabled=true;
    try{
      const options={cache:'no-store',signal:controller.signal};
      if(touch)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({sessionMarker:status.sessionMarker}),keepalive:true});
      const response=await fetch(touch?'/api/session/activity':'/api/session/status',options);
      if(response.status===401){end();return;}
      if(response.status===409){stopped=true;document.body.style.visibility='hidden';location.reload();return;}
      if(!response.ok)throw Error('Session verification unavailable');
      accept(await response.json());
      if(touch)lastTouch=Date.now();
    }catch{
      if(Math.min(status.idleExpiresAt,status.absoluteExpiresAt)<=now())end();
      else if(!panel.hidden)message.textContent='Unable to verify your session. Save your work and try again.';
    }finally{clearTimeout(abort);busy=false;button.disabled=false;}
  }
  function render(){
    if(!status || stopped)return;
    const remaining=Math.min(status.idleExpiresAt,status.absoluteExpiresAt)-now();
    if(remaining<=0){
      // Another open tab could have extended the idle deadline. Ask the server.
      document.body.style.visibility='hidden';
      if(!busy)request();
      return;
    }
    document.body.style.visibility='';
    panel.hidden=remaining>status.warningMs;
    if(!panel.hidden){
      const max=status.absoluteExpiresAt<=status.idleExpiresAt;
      const seconds=Math.ceil(remaining/1000);
      heading.textContent=max?'Maximum session ending':'Session inactivity warning';
      message.textContent='Session ends in '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')+'. '+(max?'Save your work. Sign in again after expiry.':'Save your work or continue your session.');
      button.hidden=max;
    }
  }
  function activity(event){
    if(!event.isTrusted || stopped || !status || document.hidden || warn())return;
    if(Date.now()-lastTouch>=30000)request(true);
  }
  function start(initial){
    if(status || stopped)return;
    panel=document.createElement('aside');panel.id='luqSessionWarning';panel.hidden=true;
    heading=document.createElement('strong');message=document.createElement('p');button=document.createElement('button');
    button.type='button';button.textContent='Continue Session';button.addEventListener('click',()=>request(true));
    panel.setAttribute('aria-label','Session timeout warning');panel.append(heading,message,button);document.body.append(panel);
    accept(initial);
    // Only real input counts; status polling, automatic refreshes, and asset requests do not.
    for(const event of ['pointerdown','keydown','wheel'])document.addEventListener(event,activity,{capture:true,passive:true});
    const recheck=()=>{if(!document.hidden){render();request();}};
    document.addEventListener('visibilitychange',recheck);
    window.addEventListener('focus',recheck);
    setInterval(()=>{render();if(!document.hidden && Date.now()-lastCheck>=30000)request();},1000);
  }
  window.luqSessionMonitor={start};
})();

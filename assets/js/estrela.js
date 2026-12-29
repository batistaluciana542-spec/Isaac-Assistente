/* Estrela da tela inicial: ao tocar, ela se solta e cai com a gravidade do celular.
   Usa o acelerômetro (devicemotion): inclinar o celular muda para onde ela cai e balançar joga a estrela.
   Quando bate nas bordas da tela, quica alto. Sem sensor (computador), ela cai para baixo.
   Tocar nela de novo (ou começar uma conversa) faz ela voltar para o lugar. */
(function(){
 'use strict';
 const $=id=>document.getElementById(id);
 const G=9.80665,PX=150,MAXA=3*G*PX;       // px por (m/s²) e limite de aceleração
 const REST=0.9,AIR=0.12,SIZE=44;           // quique, atrito do ar (1/s), lado da estrela em px
 const IOS=/iP(hone|ad|od)/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
 let ball,home,active=false,starting=false,raf=0,last=0;
 let x=0,y=0,vx=0,vy=0,rot=0,w=0;
 let sensor=null,mode='none',lastHaptic=0,motionSeen=0;
 let orient=null;

 const toast=m=>{try{window.IsaacApp&&IsaacApp.toast(m)}catch(_){}};

 // Vetor "aceleração da bola" na tela (x para a direita, y para baixo), em m/s², a partir do sensor.
 function screenAccel(rx,ry){
  if(IOS){rx=-rx;ry=-ry}                    // iOS usa o sinal invertido
  const a=((screen.orientation&&screen.orientation.angle)||window.orientation||0)%360;
  const ang=(a+360)%360;
  if(ang===90)return[ry,rx];
  if(ang===180)return[rx,-ry];
  if(ang===270)return[-ry,-rx];
  return[-rx,ry];
 }
 function onMotion(e){
  const a=e.accelerationIncludingGravity;
  if(!a||a.x==null||a.y==null)return;
  if(a.x===0&&a.y===0&&(a.z==null||a.z===0))return;
  motionSeen=performance.now();
  const s=screenAccel(a.x,a.y);
  // Suaviza só um pouco: o que sobra de "tremida" faz a estrela reagir ao balançar.
  sensor=sensor?[sensor[0]*0.4+s[0]*0.6,sensor[1]*0.4+s[1]*0.6]:s;
  mode='motion';
 }
 function onOrient(e){
  // Plano B: aparelhos que só dão os ângulos. Reconstrói a gravidade a partir de beta/gamma.
  if(e.beta==null||e.gamma==null||mode==='motion')return;
  const b=e.beta*Math.PI/180,g=e.gamma*Math.PI/180;
  const rx=-G*Math.cos(b)*Math.sin(g),ry=G*Math.sin(b);
  const s=screenAccel(rx,ry);
  orient=s;mode='orient';
 }

 function bounds(){
  const W=document.documentElement.clientWidth||window.innerWidth;
  const H=window.innerHeight;
  return[Math.max(W-SIZE,0),Math.max(H-SIZE,0)];
 }
 function buzz(speed){
  const now=performance.now();
  if(speed<420||now-lastHaptic<150||!navigator.vibrate)return;
  lastHaptic=now;try{navigator.vibrate(Math.min(18,6+speed/120))}catch(_){}
 }
 function step(t){
  if(!active)return;
  const dt=Math.min((t-last)/1000||0.016,0.033);last=t;
  let gx=0,gy=G;                                   // sem sensor: cai para baixo
  const s=mode==='motion'?sensor:mode==='orient'?orient:null;
  if(s){gx=s[0];gy=s[1]}
  let ax=gx*PX,ay=gy*PX;
  const m=Math.hypot(ax,ay);
  if(m>MAXA){ax*=MAXA/m;ay*=MAXA/m}
  vx+=ax*dt;vy+=ay*dt;
  const drag=Math.max(0,1-AIR*dt);
  vx*=drag;vy*=drag;
  x+=vx*dt;y+=vy*dt;
  const[mx,my]=bounds();
  let hit=0;
  if(x<0){x=0;if(vx<0){hit=Math.max(hit,-vx);vx=-vx*REST;if(vx<45)vx=0}}
  else if(x>mx){x=mx;if(vx>0){hit=Math.max(hit,vx);vx=-vx*REST;if(vx>-45)vx=0}}
  if(y<0){y=0;if(vy<0){hit=Math.max(hit,-vy);vy=-vy*REST;if(vy<45)vy=0}}
  else if(y>my){y=my;if(vy>0){hit=Math.max(hit,vy);vy=-vy*REST;if(vy>-45)vy=0}}
  // Giro: acompanha a velocidade; ao bater, o giro muda.
  if(hit){w+=(vx+vy)*0.004*(Math.random()<.5?-1:1);buzz(hit)}
  w*=Math.max(0,1-0.6*dt);
  rot+=w*dt;
  draw();
  raf=requestAnimationFrame(step);
 }
 function draw(){ball.style.transform='translate('+x.toFixed(1)+'px,'+y.toFixed(1)+'px) rotate('+rot.toFixed(3)+'rad)'}

 async function askPermission(){
  // No iPhone o sensor só liga depois de uma permissão pedida num toque.
  const D=window.DeviceMotionEvent;
  if(D&&typeof D.requestPermission==='function'){
   try{return (await D.requestPermission())==='granted'}catch(_){return false}
  }
  return true;
 }

 async function start(){
  if(active||starting||!ball)return;
  starting=true;
  const ok=await askPermission();
  starting=false;
  const r=ball.getBoundingClientRect();
  x=r.left;y=r.top;vx=0;vy=0;rot=0;w=0;sensor=null;orient=null;mode='none';
  ball.style.transition='none';
  document.body.appendChild(ball);
  ball.classList.add('wt-free');
  draw();
  active=true;
  window.addEventListener('devicemotion',onMotion);
  window.addEventListener('deviceorientation',onOrient);
  last=performance.now();
  raf=requestAnimationFrame(step);
  if(!ok)toast('Sem acesso ao sensor de movimento: a estrela só cai para baixo.');
  else if(!localStorage.getItem('isaac_star_hint')){
   try{localStorage.setItem('isaac_star_hint','1')}catch(_){}
   toast('Incline ou balance o celular. Toque na estrela de novo para ela voltar.');
  }
 }

 function settle(){
  ball.classList.remove('wt-free');
  ball.style.transform='';ball.style.transition='';
  home.appendChild(ball);
 }
 function stop(instant){
  if(!active)return;
  active=false;cancelAnimationFrame(raf);
  window.removeEventListener('devicemotion',onMotion);
  window.removeEventListener('deviceorientation',onOrient);
  const h=home.getBoundingClientRect();
  const visible=h.width>0&&!instant;
  if(!visible)return settle();
  // Volta deslizando até o lugar de origem.
  rot=rot%(2*Math.PI);draw();void ball.offsetWidth;   // evita voltar girando várias voltas
  ball.style.transition='transform .5s cubic-bezier(.2,.9,.25,1)';
  ball.style.transform='translate('+h.left+'px,'+h.top+'px) rotate(0rad)';
  let done=false;
  const fin=()=>{if(done)return;done=true;settle()};
  ball.addEventListener('transitionend',fin,{once:true});
  setTimeout(fin,650);
 }

 function init(){
  ball=$('wt-ball');home=$('wt-star');
  if(!ball||!home)return;
  ball.addEventListener('click',()=>{active?stop(false):start()});
  // Ao começar uma conversa, a tela inicial some: a estrela volta na hora.
  const ws=$('welcome-screen');
  if(ws)new MutationObserver(()=>{if(active&&ws.classList.contains('hidden'))stop(true)}).observe(ws,{attributes:true,attributeFilter:['class']});
  // Aba em segundo plano: pausa a animação.
  document.addEventListener('visibilitychange',()=>{
   if(!active)return;
   if(document.hidden){cancelAnimationFrame(raf)}else{last=performance.now();raf=requestAnimationFrame(step)}
  });
  window.IsaacStar={start,stop,isActive:()=>active};
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();

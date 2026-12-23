/* Login (Supabase Auth). Visitante continua podendo conversar; entrar libera anotações, lembretes,
   lista de compras e correções guardadas por pessoa. Carrega ANTES do app.js. */
(function(){
 'use strict';
 const KEY='isaac_auth_v1';
 let cfg={enabled:false,url:'',anonKey:''};
 let session=null;
 try{session=JSON.parse(localStorage.getItem(KEY)||'null')}catch(_){session=null}
 if(session&&!session.access_token)session=null;

 /* Cada pessoa tem o próprio histórico neste aparelho. */
 Isaac.userSuffix=session&&session.id?'_'+String(session.id).replace(/[^a-zA-Z0-9_-]/g,'').slice(0,40):'';
 Isaac.userToken=function(){return session&&session.access_token||''};
 const baseHeaders=Isaac.headers;
 Isaac.headers=function(extra){
  const h=baseHeaders(extra);
  const t=Isaac.userToken();
  if(t)h['x-isaac-user-token']=t;
  return h;
 };

 function store(s){
  session=s;
  try{s?localStorage.setItem(KEY,JSON.stringify(s)):localStorage.removeItem(KEY)}catch(_){}
 }
 function sessionFrom(data,prev){
  if(!data||!data.access_token)return null;
  const u=data.user||{};
  return {
   access_token:data.access_token,
   refresh_token:data.refresh_token||(prev&&prev.refresh_token)||'',
   expires_at:Date.now()+(Number(data.expires_in)||3600)*1000,
   id:u.id||(prev&&prev.id)||'',
   email:u.email||(prev&&prev.email)||'',
   name:(u.user_metadata&&(u.user_metadata.full_name||u.user_metadata.name))||(prev&&prev.name)||''
  };
 }
 async function gotrue(path,body,token){
  const r=await fetch(cfg.url+'/auth/v1/'+path,{
   method:body?'POST':'GET',
   headers:Object.assign({apikey:cfg.anonKey,'Content-Type':'application/json'},token?{Authorization:'Bearer '+token}:{}),
   body:body?JSON.stringify(body):undefined
  });
  let data=null;try{data=await r.json()}catch(_){}
  if(!r.ok)throw Error(friendly((data&&(data.msg||data.error_description||data.message||data.error))||('HTTP '+r.status)));
  return data;
 }
 function friendly(m){
  m=String(m);
  if(/invalid login credentials/i.test(m))return 'E-mail ou senha incorretos.';
  if(/already registered|already been registered/i.test(m))return 'Esse e-mail já tem conta. Use “Entrar”.';
  if(/password.*(at least|short|weak)|should be at least/i.test(m))return 'A senha precisa ter pelo menos 6 caracteres.';
  if(/email not confirmed/i.test(m))return 'Confirme seu e-mail pelo link que enviamos e tente de novo.';
  if(/valid email|invalid.*email|email.*invalid/i.test(m))return 'Esse e-mail não parece válido.';
  if(/rate limit|too many/i.test(m))return 'Muitas tentativas. Espere um pouco e tente de novo.';
  return m;
 }

 /* Renova o token antes de vencer. */
 async function refresh(){
  if(!cfg.enabled||!session||!session.refresh_token)return;
  if(session.expires_at-Date.now()>120000)return;
  try{
   const data=await gotrue('token?grant_type=refresh_token',{refresh_token:session.refresh_token});
   store(sessionFrom(data,session));
  }catch(e){
   if(/invalid|expired|not found|revoked/i.test(String(e.message))){store(null);render();}
  }
 }

 const $=id=>document.getElementById(id);
 function toast(m){const t=$('toast');if(!t)return;$('toast-msg').textContent=m;t.classList.remove('opacity-0','pointer-events-none');t.classList.add('opacity-100');setTimeout(()=>{t.classList.add('opacity-0','pointer-events-none');t.classList.remove('opacity-100')},2600)}
 let mode='login';

 function render(){
  const av=$('avatar-letter');if(!av)return;
  const who=session&&(session.name||session.email)||'';
  av.textContent=who?who.trim().charAt(0).toUpperCase():'U';
  const btn=$('avatar-btn');
  if(btn)btn.title=session?('Conta: '+(session.email||who)):(cfg.enabled?'Entrar':'Conta');
  if($('account-name'))$('account-name').textContent=session&&session.name||'Minha conta';
  if($('account-email'))$('account-email').textContent=session&&session.email||'';
 }
 function toggleMenu(force){
  const m=$('account-menu');if(!m)return;
  const open=force!==undefined?force:m.classList.contains('hidden');
  m.classList.toggle('hidden',!open);
 }
 function openModal(){
  const m=$('auth-modal');if(!m)return;
  setMode('login');$('auth-error').textContent='';$('auth-info').textContent='';
  m.classList.remove('hidden');m.classList.add('flex');
  setTimeout(()=>{try{$('auth-email').focus()}catch(_){}},50);
 }
 function closeModal(){const m=$('auth-modal');if(m){m.classList.add('hidden');m.classList.remove('flex')}}
 function setMode(x){
  mode=x;
  $('auth-title').textContent=x==='login'?'Entrar no Isaac':'Criar conta';
  $('auth-submit').textContent=x==='login'?'Entrar':'Criar conta';
  $('auth-switch').textContent=x==='login'?'Não tem conta? Criar conta':'Já tem conta? Entrar';
  $('auth-pass').setAttribute('autocomplete',x==='login'?'current-password':'new-password');
 }
 function finish(s,msg){
  store(s);
  toast(msg);
  setTimeout(()=>location.reload(),400); // recarrega para carregar o histórico da conta
 }
 async function submit(e){
  e.preventDefault();
  const email=$('auth-email').value.trim(),password=$('auth-pass').value;
  const err=$('auth-error'),info=$('auth-info'),btn=$('auth-submit');
  err.textContent='';info.textContent='';
  if(!email||!password){err.textContent='Preencha e-mail e senha.';return}
  btn.disabled=true;
  try{
   if(mode==='signup'){
    const data=await gotrue('signup',{email,password});
    const s=sessionFrom(data);
    if(s&&s.id)return finish(s,'Conta criada. Bem-vindo!');
    info.textContent='Conta criada! Confirme seu e-mail pelo link que enviamos e depois entre.';
    setMode('login');
   }else{
    const data=await gotrue('token?grant_type=password',{email,password});
    finish(sessionFrom(data),'Bem-vindo de volta!');
   }
  }catch(ex){err.textContent=ex.message||'Não deu certo. Tente de novo.'}
  finally{btn.disabled=false}
 }
 function google(){
  if(!cfg.enabled)return;
  location.href=cfg.url+'/auth/v1/authorize?provider=google&redirect_to='+encodeURIComponent(location.origin+'/');
 }
 async function logout(){
  const t=session&&session.access_token;
  store(null);
  try{if(t)await gotrue('logout',{},t)}catch(_){}
  location.reload();
 }

 /* Volta do Google: tokens vêm na parte # do endereço. */
 async function consumeHash(){
  if(!/access_token=/.test(location.hash))return false;
  const p=new URLSearchParams(location.hash.replace(/^#/,''));
  const at=p.get('access_token');
  history.replaceState(null,'',location.pathname+location.search);
  if(!at)return false;
  try{
   const user=await gotrue('user',null,at);
   store(sessionFrom({access_token:at,refresh_token:p.get('refresh_token')||'',expires_in:p.get('expires_in'),user}));
   return true;
  }catch(_){return false}
 }

 async function init(){
  try{
   const r=await fetch('/api/auth/config',{credentials:'same-origin',headers:Isaac.headers()});
   if(r.ok)cfg=await r.json();
  }catch(_){}
  if(cfg.enabled){
   const hadHash=/access_token=/.test(location.hash);
   if(await consumeHash()){location.reload();return}
   if(hadHash)toast('Não consegui entrar com o Google. Tente de novo.');
   await refresh();
   setInterval(refresh,60000);
   document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
  }
  render();
 }

 document.addEventListener('DOMContentLoaded',()=>{
  $('avatar-btn')&&$('avatar-btn').addEventListener('click',e=>{
   e.stopPropagation();
   if(!cfg.enabled){toast('Login ainda não está ativado neste site.');return}
   session?toggleMenu():openModal();
  });
  $('account-logout')&&$('account-logout').addEventListener('click',logout);
  document.addEventListener('click',e=>{const m=$('account-menu');if(m&&!m.classList.contains('hidden')&&!m.contains(e.target))toggleMenu(false)});
  $('auth-form')&&$('auth-form').addEventListener('submit',submit);
  $('auth-switch')&&$('auth-switch').addEventListener('click',()=>setMode(mode==='login'?'signup':'login'));
  $('auth-google')&&$('auth-google').addEventListener('click',google);
  $('auth-close')&&$('auth-close').addEventListener('click',closeModal);
  $('auth-modal')&&$('auth-modal').addEventListener('click',e=>{if(e.target===$('auth-modal'))closeModal()});
  init();
 });
})();

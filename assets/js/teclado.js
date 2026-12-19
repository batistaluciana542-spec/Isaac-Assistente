(function(){
 const button=document.getElementById('isaacHiddenKeyboardButton');
 const input=document.getElementById('isaacTextComposer');
 const send=document.getElementById('isaacTextSend');
 if(!button||!input||!send)return;
 let opening=false;
 function openKeyboard(e){
  if(e){e.stopPropagation();}
  if(opening)return;
  opening=true;
  input.classList.add('open');
  if(window.isaacMonitorAdd)window.isaacMonitorAdd('TECLADO','Botão de escrita acionado.');
  try{input.focus({preventScroll:true})}catch(_){try{input.focus()}catch(__){}}
  setTimeout(()=>{try{input.focus({preventScroll:true})}catch(_){}},50);
  setTimeout(()=>{try{input.focus({preventScroll:true})}catch(_){}},180);
  setTimeout(()=>{opening=false},1000);
 }
 button.addEventListener('pointerdown',openKeyboard,{capture:true,passive:true});
 button.addEventListener('pointerup',openKeyboard,{capture:true,passive:true});
 button.addEventListener('touchstart',openKeyboard,{capture:true,passive:true});
 button.addEventListener('touchend',openKeyboard,{capture:true,passive:true});
 button.addEventListener('click',openKeyboard,{capture:true});
 send.addEventListener('click',function(){sendTextToIsaac(input.value)});
 input.addEventListener('keydown',function(e){
   if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();sendTextToIsaac(input.value);}
 });
 input.addEventListener('focus',function(){input.classList.add('open')});
})();

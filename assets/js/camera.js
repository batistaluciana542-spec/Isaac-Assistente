(function(){
  const button=document.getElementById('isaacCameraCallButton');
  const recording=document.getElementById('isaacCameraRecording');
  const question=document.getElementById('isaacCameraQuestion');
  const yes=document.getElementById('isaacCameraQuestionYes');
  const no=document.getElementById('isaacCameraQuestionNo');
  if(!button||!recording||!question||!yes||!no)return;

  let stream=null;
  let recorder=null;
  let chunks=[];
  let questionTimer=null;
  let recordingStartedAt=0;
  let videoPreview=null;
  let recordedBlob=null;
  let stopFinalized=false;

  window.isaacCameraBusy=false;
  window.isaacCameraRecorder=null;

  function log(type,msg){
    if(window.isaacMonitorAdd)window.isaacMonitorAdd(type,msg);
  }

  function setButton(state){
    button.disabled=false;
    button.classList.toggle('recording',state==='recording');
    button.textContent=state==='recording'?'PARAR':'CÂMERA';
  }

  function closeQuestion(){
    question.classList.remove('open');
    question.setAttribute('aria-hidden','true');
  }

  function stopStream(){
    if(stream){
      stream.getTracks().forEach(t=>{try{t.stop()}catch(_){}});
      stream=null;
    }
    if(videoPreview){
      try{videoPreview.pause()}catch(_){}
      videoPreview.srcObject=null;
      videoPreview.remove();
      videoPreview=null;
    }
  }

  function stopRecorder(){
    if(recorder && recorder.state!=='inactive'){
      try{recorder.stop()}catch(_){}
    }
  }

  function createPreview(){
    // A câmera grava normalmente, mas não exibe a prévia na tela.
    // Isso deixa a esfera/interface completamente livre de elementos sobrepostos.
    return;
  }

  function showQuestion(){
    if(!window.isaacCameraBusy)return;
    question.classList.add('open');
    question.setAttribute('aria-hidden','false');
    log('CÂMERA','5 segundos concluídos. Aguardando decisão: Enviar Perguntas?');
  }

  async function uploadRecording(blob){
    if(!blob||!blob.size){
      log('ERRO CÂMERA','Nenhum vídeo foi gravado.');
      return;
    }
    log('CÂMERA','Enviando vídeo ao Supabase...');
    try{
      const mime=String(blob.type||'video/webm').split(';')[0].trim()||'video/webm';
      const response=await fetch('/api/camera/upload',{
        method:'POST',
        headers:{'Content-Type':mime},
        credentials:'same-origin',
        body:blob
      });
      const data=await response.json().catch(()=>({}));
      if(!response.ok||!data.ok)throw new Error(data.error||('HTTP '+response.status));
      log('CÂMERA','Vídeo enviado com sucesso ao Supabase. Caminho: '+String(data.path||''));
    }catch(e){
      log('ERRO CÂMERA','Falha ao enviar vídeo: '+String(e&&e.message||e));
    }
  }

  async function startCamera(){
    if(window.isaacCameraBusy)return;
    window.isaacCameraBusy=true;
    closeQuestion();
    chunks=[];
    recordedBlob=null;
    stopFinalized=false;
    setButton('recording');
    // A gravação é silenciosa na interface. Nenhum indicador ocupa a tela.
    recording.classList.remove('open');
    log('CÂMERA','Solicitando permissão da câmera...');
    try{
      if(!window.isSecureContext)throw new Error('A câmera só pode ser usada em conexão segura (HTTPS).');
      if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia)throw new Error('Este navegador não disponibilizou acesso à câmera.');
      stream=await navigator.mediaDevices.getUserMedia({
        video:{facingMode:{ideal:'user'},width:{ideal:1280},height:{ideal:720}},
        audio:false
      });
      if(!stream.getVideoTracks().length)throw new Error('A câmera não forneceu uma faixa de vídeo.');
      createPreview();
      const mimeCandidates=[
        'video/webm;codecs=vp8',
        'video/webm;codecs=vp9',
        'video/webm'
      ];
      const mimeType=mimeCandidates.find(x=>{
        try{return MediaRecorder.isTypeSupported(x)}catch(_){return false}
      })||'';
      recorder=new MediaRecorder(stream,mimeType?{mimeType}:undefined);
      window.isaacCameraRecorder=recorder;
      recorder.ondataavailable=e=>{if(e.data&&e.data.size)chunks.push(e.data);};
      recorder.onerror=e=>log('ERRO CÂMERA','Erro do gravador: '+String(e?.error?.message||'não foi possível gravar.'));
      recorder.onstop=()=>{
        const finalMime=String(recorder?.mimeType||'video/webm').split(';')[0].trim()||'video/webm';
        const finalChunks=chunks.filter(part=>part&&part.size>0);
        const blob=finalChunks.length?new Blob(finalChunks,{type:finalMime}):null;
        recordedBlob=blob&&blob.size?blob:null;
        stopFinalized=true;
        chunks=[];
        log('CÂMERA',recordedBlob?'Vídeo finalizado: '+recordedBlob.size+' bytes ('+finalMime+').':'Nenhum dado de vídeo foi produzido.');
        stopStream();
        recorder=null;
        window.isaacCameraRecorder=null;
        setButton('idle');
        if(recordedBlob)showQuestion();
        else{
          window.isaacCameraBusy=false;
          log('ERRO CÂMERA','A gravação terminou sem dados para enviar.');
        }
      };
      recorder.start();
      recordingStartedAt=Date.now();
      log('CÂMERA','Câmera autorizada e gravação iniciada. Microfone desativado.');
      clearTimeout(questionTimer);
      // Grava exatamente 5 segundos. Depois para e só então mostra a pergunta.
      questionTimer=setTimeout(()=>{
        if(recorder && recorder.state==='recording'){
          log('CÂMERA','5 segundos concluídos. Encerrando a gravação.');
          try{recorder.stop()}catch(_){}
        }else if(!stopFinalized){
          log('ERRO CÂMERA','O gravador não estava ativo ao completar os 5 segundos.');
          window.isaacCameraBusy=false;
          stopStream();
          setButton('idle');
        }
      },5000);
    }catch(e){
      log('ERRO CÂMERA','Não foi possível abrir a câmera: '+String(e?.name||'Erro')+' - '+String(e?.message||e));
      stopStream();
      recorder=null;
      window.isaacCameraRecorder=null;
      window.isaacCameraBusy=false;
      recording.classList.remove('open');
      setButton('idle');
    }
  }

  async function finish(keep){
    clearTimeout(questionTimer);
    closeQuestion();
    if(recorder&&recorder.state!=='inactive'){
      log('CÂMERA','Finalizando gravação antes da decisão...');
      window.isaacCameraKeepRecording=!!keep;
      stopRecorder();
      return;
    }
    const blob=recordedBlob;
    if(keep){
      if(blob){
        await uploadRecording(blob);
        log('CÂMERA','Processamento do vídeo concluído.');
      }else{
        log('ERRO CÂMERA','Não existe vídeo finalizado para enviar.');
      }
    }else{
      log('CÂMERA','Gravação descartada e não enviada.');
    }
    recordedBlob=null;
    chunks=[];
    stopStream();
    recorder=null;
    window.isaacCameraRecorder=null;
    window.isaacCameraKeepRecording=false;
    window.isaacCameraBusy=false;
    recording.classList.remove('open');
    setButton('idle');
  }

  button.addEventListener('click',async e=>{
    e.preventDefault();
    e.stopPropagation();
    if(window.isaacCameraBusy){
      await finish(false);
      return;
    }
    await startCamera();
  });

  yes.addEventListener('click',async e=>{
    e.preventDefault();
    e.stopPropagation();
    log('CÂMERA','Usuário escolheu SIM. O vídeo será enviado.');
    await finish(true);
  });

  no.addEventListener('click',async e=>{
    e.preventDefault();
    e.stopPropagation();
    log('CÂMERA','Usuário escolheu NÃO. O vídeo não será enviado.');
    await finish(true);
  });

  question.addEventListener('click',e=>{
    if(e.target===question)closeQuestion();
  });

  window.startIsaacCameraRecording=startCamera;
  window.stopIsaacCameraRecording=()=>finish(false);
  window.uploadIsaacCameraRecording=uploadRecording;
})();

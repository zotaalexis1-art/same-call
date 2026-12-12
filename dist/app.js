'use strict';
const id = name => document.getElementById(name);
const shell = document.querySelector('.app-shell') || document.querySelector('main')?.parentElement || document.body;
const tabs=[...shell.querySelectorAll('.tab-item')];
const tabBar=shell.querySelector('.tab-bar');
const live = [...shell.children].filter(el=>el!==tabBar);
const setup = document.createElement('section');
setup.className='call-setup';
setup.innerHTML='<h1>Same Call</h1><p>Start a private call with one person. Your original voice is shared. Typed messages can translate where your browser supports it.</p><label>Your language <select id="myLang"><option value="fr">French</option><option value="ro">Romanian</option><option value="en">English</option></select></label><div class="setup-actions"><button id="sampleCall" type="button">Try sample call</button><button id="hostCall" type="button">Start call</button><button id="joinCall" type="button">Accept invite</button></div><p id="setupStatus" role="status"></p><div id="signalPanel" hidden><p id="connectionHelp" class="connection-help"></p><label id="signalInputLabel"><span id="signalInputLabelText">Paste connection code</span> <textarea id="signalInput" rows="3" maxlength="60000"></textarea></label><button id="applySignal" type="button">Continue</button><label id="signalOutputLabel" hidden><span id="signalOutputLabelText">Your connection code</span> <textarea id="signalOutput" rows="3" readonly></textarea></label><button id="copySignal" type="button" hidden>Copy code</button><button id="cancelSetup" type="button">Cancel</button></div><section id="savedTemplates" class="saved-templates" aria-labelledby="savedTemplatesTitle"><h2 id="savedTemplatesTitle">Saved call templates <span class="paid-badge">Paid</span></h2><p>Reuse your language and message instead of retyping. Free calls are unchanged.</p><p id="templatesAccess" role="status">Checking paid access…</p><p class="paid-note">Paid add-on. Checkout isn’t configured until an owner-approved price is available; no payment is requested.</p><form id="templateForm" hidden><label>Template name <input id="templateName" type="text" maxlength="60" autocomplete="off" required></label><label>Message <input id="templateMessage" type="text" maxlength="400" autocomplete="off" required></label><label>Language <select id="templateLanguage"><option value="fr">French</option><option value="ro">Romanian</option><option value="en">English</option></select></label><button type="submit">Save template</button><p id="templateStatus" role="status"></p></form><div id="templateList" class="template-list"></div></section>';
shell.prepend(setup);
const textRow=document.createElement('form');
textRow.className='call-setup text-row';
textRow.innerHTML='<label>Message to translate <input id="callMessage" type="text" maxlength="400" autocomplete="off"></label><button>Send</button>';
id('audioModeBtn').parentElement.after(textRow);
const audio=document.createElement('audio');
audio.autoplay=true; audio.playsInline=true; audio.hidden=true;
shell.append(audio);
let pc,channel,stream,role,stage,start=0,mode='setup',revision=0,muted=false,outputMuted=false,translated=true,last,translator;
const sample={original:'Bună ziua! Cum merge totul?',translation:'Bonjour ! Comment ça va ?',source:'ro',target:'fr'};
const speechLang={fr:'fr-FR',ro:'ro-RO',en:'en-US'};
function show(isLive) {
  live.forEach(el=>el.hidden=!isLive);
  setup.hidden=isLive;
  textRow.hidden=mode!=='call';
  shell.classList.toggle('real-call',mode==='call');
  for(const [index,tab] of tabs.entries()) {
    const selected=index===(mode==='sample'?1:mode==='call'?0:role==='guest'?2:0);
    tab.classList.toggle('active',selected);
    if(selected) tab.setAttribute('aria-current','page');
    else tab.removeAttribute('aria-current');
    tab.disabled=mode==='call';
  }
  const demo=mode==='sample';
  for(const [card,name,initial] of [['leaCard',demo?'Léa · FR':'You','Y'],['bunicaCard',demo?'Bunica · RO':'Guest','G']]) {
    id(card).querySelector('.name-tag').textContent=name;
    id(card).dataset.initial=initial;
  }
  id('audioModeBtn').hidden=mode==='call';
}
function status(text){id('setupStatus').textContent=text;}
function onCall(text){id('liveStatusText').textContent=text;}
function close() {
  revision++;
  stream?.getTracks().forEach(track=>track.stop());
  pc?.close(); stream=pc=channel=null; stage=role=null;
  audio.srcObject=null;
  window.speechSynthesis?.cancel();
  start=0; mode='setup'; muted=outputMuted=false;translated=true;
  for(const name of ['muteBtn','speakerBtn']) {id(name).classList.remove('active');id(name).setAttribute('aria-pressed','false');}
  id('audioModeBtn').textContent='Hearing: Translated';
  id('audioModeBtn').classList.add('active');id('audioModeBtn').setAttribute('aria-pressed','true');
  id('muteBtn').setAttribute('aria-label','Mute microphone');
  id('speakerBtn').setAttribute('aria-label','Mute incoming audio');
  id('signalInput').value=''; id('signalOutput').value='';
  id('signalPanel').hidden=true;
  id('copySignal').textContent='Copy code';
  id('connectionHelp').textContent='';
  for(const name of ['hostCall','joinCall','sampleCall','applySignal']) id(name).disabled=false;
  show(false);
}
function line(value) {
  last=value;
  id('originalLine').textContent=value.original;
  id('translatedLine').textContent=value.translation||'Translation unavailable on this device.';
}
function speakLast() {
  if(!last||outputMuted||!('speechSynthesis' in window)) return;
  const useTranslation=translated&&last.translation;
  const words=new SpeechSynthesisUtterance(useTranslation?last.translation:last.original);
  words.lang=speechLang[useTranslation?last.target:last.source];
  speechSynthesis.cancel();speechSynthesis.speak(words);
}
function openSample(play=false) {
  close();
  mode='sample';
  id('callTimer').textContent='Sample call';
  show(true);
  line(sample);
  onCall('Sample · Romanian to French');
  if(play) {start=Date.now();speakLast();}
}
id('sampleCall').onclick=()=>openSample(true);
for(const el of document.querySelectorAll('[aria-label="Back"], #endBtn')) el.onclick=()=>{
  if(mode==='call'){close();status('Call ended.');}
  else {close();status('Choose Start call or Accept invite.');}
};
id('replayBtn').onclick=speakLast;
id('muteBtn').onclick=()=>{
  muted=!muted;stream?.getAudioTracks().forEach(track=>track.enabled=!muted);
  id('muteBtn').classList.toggle('active',muted);id('muteBtn').setAttribute('aria-pressed',String(muted));
};
id('speakerBtn').onclick=()=>{
  outputMuted=!outputMuted;audio.muted=outputMuted;
  if(outputMuted) window.speechSynthesis?.cancel();
  else if(audio.srcObject) audio.play().catch(()=>{});
  id('speakerBtn').classList.toggle('active',outputMuted);
  id('speakerBtn').setAttribute('aria-pressed',String(outputMuted));
  id('speakerBtn').setAttribute('aria-label', outputMuted?'Unmute incoming audio':'Mute incoming audio');
};
id('audioModeBtn').onclick=()=>{
  translated=!translated;
  id('audioModeBtn').textContent=translated?'Hearing: Translated':'Hearing: Original';
  id('audioModeBtn').classList.toggle('active',translated);id('audioModeBtn').setAttribute('aria-pressed',String(translated));
  if(mode==='sample') speakLast();
};
function encode(description){return btoa(JSON.stringify({type:description.type,sdp:description.sdp}));}
function decode(value,type){
  if(value.length>60000) throw Error('Code too long');
  const parsed=JSON.parse(atob(value.trim()));
  if(parsed.type!==type||typeof parsed.sdp!=='string') throw Error('Wrong connection code');
  return {type,sdp:parsed.sdp};
}
function gather(connection) {
  if(connection.iceGatheringState==='complete') return Promise.resolve();
  return new Promise(resolve=>{
    function finish(){clearTimeout(timer);connection.removeEventListener('icegatheringstatechange',change);resolve();}
    function change(){if(connection.iceGatheringState==='complete')finish();}
    const timer=setTimeout(finish,5500);
    connection.addEventListener('icegatheringstatechange',change);
  });
}
async function createPeer(expected) {
  if(!navigator.mediaDevices?.getUserMedia||!window.RTCPeerConnection) throw Error('This browser cannot make a microphone call.');
  const media=await navigator.mediaDevices.getUserMedia({audio:true});
  if(expected!==revision){media.getTracks().forEach(t=>t.stop());throw Error('Cancelled');}
  stream=media;
  const connection=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]});
  pc=connection;
  media.getTracks().forEach(t=>connection.addTrack(t,media));
  connection.ontrack=event=>{
    audio.srcObject=event.streams[0];audio.muted=outputMuted;
    audio.play().catch(()=>onCall('Connected · tap the speaker control to enable audio'));
  };
  connection.onconnectionstatechange=()=>{
    if(pc!==connection) return;
    if(connection.connectionState==='connected') {
      mode='call';start=Date.now();show(true);
      line({original:'You’re connected.',translation:'Voice is original. Send a message to try browser translation.'});
      onCall('Connected · original voice');
    }
    if(connection.connectionState==='failed'){close();status('The networks could not connect. Try another Wi-Fi or mobile network.');}
    if(connection.connectionState==='disconnected')onCall('Connection interrupted · reconnecting');
  };
  connection.ondatachannel=event=>bindChannel(event.channel);
  return connection;
}
function bindChannel(next) {
  channel=next;
  next.onmessage=async event=>{
    if(typeof event.data!=='string'||event.data.length>1800) return;
    try {
      const {message,language}=JSON.parse(event.data);
      if(typeof message!=='string'||!speechLang[language]) return;
      const local=id('myLang').value;
      const value={original:message,source:language,target:local,translation:local===language?message:''};
      line(value);
      if(local!==language&&window.Translator) {
        onCall('Translating message…');
        const key=language+'-'+local;
        if(translator?.key!==key) {
          const options={sourceLanguage:language,targetLanguage:local};
          const availability=await Translator.availability(options);
          if(availability==='available') translator={key,engine:await Translator.create(options)};
        }
        if(translator?.key===key) value.translation=await translator.engine.translate(message);
      }
      if(mode==='call'&&channel===next){line(value);onCall('Connected · original voice');speakLast();}
    } catch {if(mode==='call')onCall('Connected · message translation unavailable');}
  };
}
textRow.onsubmit=event=>{
  event.preventDefault();
  const input=id('callMessage'),message=input.value.trim();
  if(channel?.readyState==='open'&&message){channel.send(JSON.stringify({message,language:id('myLang').value}));input.value='';onCall('Message sent');}
};
function output(value) {
  id('signalOutput').value=value;id('signalOutputLabel').hidden=false;id('copySignal').hidden=false;
}
async function host() {
  if (!await window.reserveGuestUse(id('hostCall'),'Preparing call setup…')) return;
  close();role='host';const attempt=revision;
  id('hostCall').disabled=true;id('joinCall').disabled=true;id('sampleCall').disabled=true;id('signalPanel').hidden=false;
  id('signalInputLabel').hidden=true;id('applySignal').hidden=true;
  id('signalOutputLabel').hidden=true;id('copySignal').hidden=true;
  id('signalInputLabelText').textContent='Paste their reply code';
  id('applySignal').textContent='Connect';
  id('connectionHelp').textContent='1. Copy this invite and send it to your guest. 2. Wait for their reply code, paste it below, then Connect.';
  status('Allow microphone access to prepare your invite.');
  try {
    const connection=await createPeer(attempt);
    bindChannel(connection.createDataChannel('messages'));
    await connection.setLocalDescription(await connection.createOffer());
    await gather(connection);
    if(attempt!==revision) return;
    output(encode(connection.localDescription));stage='answer';
    id('signalOutputLabelText').textContent='1 · Send this invite code to your guest';
    id('signalInputLabel').hidden=false;id('applySignal').hidden=false;
    status('After your guest sends a reply code, paste it below.');
  } catch(e){if(attempt===revision){close();status(e.message||'Could not start the call.');}}
}
id('hostCall').onclick=host;
id('joinCall').onclick=()=>{
  close();role='guest';stage='offer';show(false);
  id('signalPanel').hidden=false;id('signalInputLabel').hidden=false;id('applySignal').hidden=false;
  id('signalOutputLabel').hidden=true;id('copySignal').hidden=true;
  id('signalInputLabelText').textContent='Paste host’s invite code';
  id('applySignal').textContent='Prepare reply';
  id('connectionHelp').textContent='Paste the invite from your host, then allow microphone access. You will receive a reply code to send back.';
  status('Paste the host’s invite code, then allow microphone access.');
};
id('cancelSetup').onclick=()=>{close();status('');};

let premiumTemplates=false;
const languageNames={fr:'French',ro:'Romanian',en:'English'};
function templateStatus(text){id('templateStatus').textContent=text;}
function renderTemplates(templates) {
  const list=id('templateList');list.replaceChildren();
  if (!templates.length) {
    const empty=document.createElement('p');empty.className='template-empty';
    empty.textContent=premiumTemplates ? 'No saved templates yet. Save a message you use often.' : '';
    if (empty.textContent) list.append(empty);return;
  }
  for (const template of templates) {
    const card=document.createElement('article');card.className='template-card';
    const title=document.createElement('p');title.className='template-title';title.textContent=template.name;
    const preview=document.createElement('p');preview.className='template-preview';preview.textContent=template.message;
    const meta=document.createElement('p');meta.className='template-meta';meta.textContent=languageNames[template.language]||template.language;
    const actions=document.createElement('div');actions.className='template-actions';
    const apply=document.createElement('button');apply.type='button';apply.textContent='Use';apply.setAttribute('aria-label',`Use template ${template.name}`);
    apply.onclick=()=>applyTemplate(template);
    const remove=document.createElement('button');remove.type='button';remove.textContent='Delete';remove.setAttribute('aria-label',`Delete template ${template.name}`);
    remove.onclick=()=>removeTemplate(template.id);
    actions.append(apply,remove);card.append(title,preview,meta,actions);list.append(card);
  }
}
function applyTemplate(template) {
  if (!['fr','ro','en'].includes(template.language)) return;
  id('myLang').value=template.language;
  id('callMessage').value=String(template.message||'').slice(0,400);
  templateStatus(`“${template.name}” is ready. Nothing is sent until you press Send.`);
  status(mode==='call' ? 'Template ready. Press Send when you are ready.' : 'Template ready. Start or accept a call, then press Send.');
}
async function readTemplateError(response,fallback) {
  try {const body=await response.json();return body.error||fallback;}catch{return fallback;}
}
async function loadTemplates() {
  if (!premiumTemplates) return;
  try {
    const response=await fetch('/account-api/templates',{signal:AbortSignal.timeout(8000)});
    if (!response.ok) throw Error(await readTemplateError(response,'Could not load saved templates.'));
    const {templates=[]}=await response.json();renderTemplates(templates);
  } catch {id('templatesAccess').textContent='Saved templates are temporarily unavailable. Your calls are still free.';renderTemplates([]);}
}
async function refreshTemplates() {
  let account={};
  try {const response=await fetch('/account-api/status',{signal:AbortSignal.timeout(8000)});if (response.ok) account=await response.json();}catch{}
  premiumTemplates=account.premium===true;
  id('templateForm').hidden=!premiumTemplates;
  if (!account.authenticated) {
    id('templatesAccess').textContent='Sign in with an active paid plan to unlock. Guest and signed-in free calls remain available.';
    renderTemplates([]);return;
  }
  if (!premiumTemplates) {
    id('templatesAccess').textContent='Paid access isn’t active. You can still make every call; checkout isn’t configured until an approved price is available.';
    renderTemplates([]);return;
  }
  id('templatesAccess').textContent='Paid access active. Save up to 50 reusable templates. Nothing is sent until you press Send.';
  await loadTemplates();
}
id('templateForm').onsubmit=async event=>{
  event.preventDefault();
  const name=id('templateName').value.trim(),message=id('templateMessage').value.trim(),language=id('templateLanguage').value;
  if (!name||!message){templateStatus('Add a template name and message.');return;}
  const button=event.submitter||id('templateForm').querySelector('button[type=submit]');if (button) button.disabled=true;
  templateStatus('Saving…');
  try {
    const response=await fetch('/account-api/templates',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,message,language}),signal:AbortSignal.timeout(8000)});
    if (!response.ok) throw Error(await readTemplateError(response,'Could not save this template.'));
    id('templateName').value='';id('templateMessage').value='';templateStatus('Template saved.');await loadTemplates();
  } catch(error) {templateStatus(error.message||'Could not save this template.');}
  finally {if (button) button.disabled=false;}
};
async function removeTemplate(id) {
  templateStatus('Deleting…');
  try {
    const response=await fetch('/account-api/templates/delete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id}),signal:AbortSignal.timeout(8000)});
    if (!response.ok) throw Error(await readTemplateError(response,'Could not delete this template.'));
    templateStatus('Template deleted.');await loadTemplates();
  } catch(error) {templateStatus(error.message||'Could not delete this template.');}
}
refreshTemplates();
id('applySignal').onclick=async()=>{
  const attempt=revision;
  try {
    const description=decode(id('signalInput').value,stage);
    id('applySignal').disabled=true;
    if(role==='host') {
      await pc.setRemoteDescription(description);
      if(attempt===revision) status('Connecting…');
    } else {
      if (!await window.reserveGuestUse(null,'Checking call access…') || attempt!==revision) {id('applySignal').disabled=false;return;}
      const connection=await createPeer(attempt);
      await connection.setRemoteDescription(description);
      await connection.setLocalDescription(await connection.createAnswer());
      await gather(connection);
      if(attempt!==revision) return;
      output(encode(connection.localDescription));
      id('signalOutputLabelText').textContent='2 · Send this reply code to your host';
      status('Copy this reply and send it to your host. The call connects when your host pastes it.');
    }
  } catch {if(attempt===revision){id('applySignal').disabled=false;status('Could not use that code. Check it and try again.');}}
};
id('copySignal').onclick=async()=>{try{await navigator.clipboard.writeText(id('signalOutput').value);id('copySignal').textContent='Copied';}catch{id('signalOutput').select();status('Copy wasn’t available. Select the code and copy it manually.');}};
setInterval(()=>{
  if(!start)return;
  const s=Math.floor((Date.now()-start)/1000);
  id('callTimer').textContent=String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');
},250);
tabs[0].onclick=()=>{close();status('Start a private browser call.');};
tabs[1].onclick=()=>openSample(true);
tabs[2].onclick=()=>id('joinCall').click();
openSample();

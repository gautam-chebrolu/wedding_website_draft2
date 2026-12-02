(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var state = null, timer = null, saving = null, lookupSequence = 0, openSequence = 0;
  function attendee() { return {id:crypto.randomUUID(),name:'',email:'',phone:''}; }
  function payload() { return {RSVP:state.RSVP,attendees:state.attendees}; }
  function dirty() { return state && JSON.stringify(payload()) !== state.saved; }
  function status(text, bad) {
    $('atl-save-status').textContent = text;
    $('atl-save-status').classList.toggle('is-error',!!bad);
  }
  async function api(body) {
    var res = await fetch('/api/atl-rsvp',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),keepalive:true});
    var data;
    try { data = await res.json(); } catch (_) { throw new Error('Connection interrupted. Your changes have not saved. Please retry.'); }
    if (!res.ok) { var error = new Error(data.error || 'Your changes have not saved. Please retry.'); error.status = res.status; throw error; }
    return data;
  }
  function valid() {
    for (var a of state.attendees) {
      if (a.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email.trim())) return 'Enter a complete email address or leave it blank. Your changes have not saved yet.';
      var phone = a.phone.replace(/\D/g,'');
      if (a.phone.trim() && (phone.length<7 || phone.length>15)) return 'Enter a complete phone number or leave it blank. Your changes have not saved yet.';
    }
    return '';
  }
  async function saveNow() {
    clearTimeout(timer);
    if (!state || state.conflict) return !state || !dirty();
    if (saving) { await saving; return dirty() ? saveNow() : true; }
    if (!dirty()) return true;
    var invalid = valid();
    if (invalid) { status(invalid,true); return false; }
    var active = state, snapshot = JSON.stringify(payload());
    status('Saving…'); $('atl-save-retry').hidden = true;
    var success = false;
    saving = (async function () {
      try {
        var data = await api(Object.assign({action:'save',id:active.id,token:active.token,version:active.version},JSON.parse(snapshot)));
        active.version = data.party.version; active.saved = snapshot;
        status(dirty() ? 'Changes waiting to save…' : 'All changes saved.');
        success = true;
      } catch (e) {
        status(e.message || 'Your changes have not saved. Please retry.',true);
        active.conflict = e.status===409 || e.status===403 || e.status===404;
        $('atl-save-retry').hidden = active.conflict;
        $('atl-reload-party').hidden = !active.conflict;
      }
    })();
    await saving; saving = null;
    if (success && dirty()) return saveNow();
    return success;
  }
  function changed(immediate) {
    status('Unsaved changes…'); clearTimeout(timer);
    if (immediate) saveNow(); else timer = setTimeout(saveNow,2000);
  }
  function renderAttendees() {
    $('atl-attendees').replaceChildren();
    state.attendees.forEach(function (a,i) {
      var card = document.createElement('fieldset'); card.className = 'atl-attendee'; card.dataset.id = a.id;
      var legend = document.createElement('legend'); legend.textContent = 'Attendee '+(i+1); card.appendChild(legend);
      var grid = document.createElement('div'); grid.className = 'atl-attendee-fields';
      ['name','email','phone'].forEach(function (key) {
        var label = document.createElement('label'); label.textContent = {name:'Full name',email:'Email (optional)',phone:'Phone (optional)'}[key];
        var input = document.createElement('input'); input.type = {name:'text',email:'email',phone:'tel'}[key];
        input.autocomplete = 'off'; input.maxLength = {name:160,email:254,phone:40}[key]; input.value = a[key]; input.dataset.field = key;
        input.placeholder = key==='name' ? 'Full name' : key==='email' ? 'Email address' : 'Phone number';
        label.appendChild(input); grid.appendChild(label);
      });
      var row = document.createElement('div'); row.className = 'atl-attendee-row'; row.appendChild(grid);
      var remove = document.createElement('button'); remove.type='button'; remove.className='atl-remove-attendee'; remove.dataset.remove=a.id;
      remove.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6M14 10v6"/></svg>';
      remove.setAttribute('aria-label','Remove attendee '+(i+1)); remove.title='Remove attendee '+(i+1); row.appendChild(remove); card.appendChild(row);
      $('atl-attendees').appendChild(card);
    });
    $('atl-add-attendee').disabled = state.attendees.length>=50;
  }
  async function openParty(match, discard) {
    if (!discard && !(await saveNow())) return;
    var sequence = ++openSequence;
    $('atl-lookup-message').textContent='Loading your RSVP…';
    try {
      var result=await api({action:'open',id:match.id,token:match.token});
      if (sequence !== openSequence) return;
      state=Object.assign({},result.party,{token:match.token,conflict:false}); state.saved=JSON.stringify(payload());
      $('atl-party-name').textContent=state.name;
      document.querySelectorAll('[name="atl-response"]').forEach(function(r){r.checked=r.value===state.RSVP;});
      $('atl-rsvp-editor').hidden=false; $('atl-save-retry').hidden=true; $('atl-reload-party').hidden=true;
      $('atl-lookup-message').textContent=''; renderAttendees(); status('Your RSVP is '+state.RSVP+'.');
      $('atl-rsvp-editor').scrollIntoView({behavior:'smooth',block:'start'});
    } catch(e) { $('atl-lookup-message').textContent=e.message; }
  }
  $('atl-lookup').addEventListener('submit',async function(e){
    e.preventDefault(); if (!(await saveNow())) return;
    var seq=++lookupSequence,button=this.querySelector('button');button.disabled=true;
    $('atl-lookup-results').replaceChildren();$('atl-lookup-message').textContent='Looking up your party…';
    try {
      var result=await api({action:'lookup',query:$('atl-lookup-query').value});
      if(seq!==lookupSequence)return;
      if(result.parties.length===1){await openParty(result.parties[0]);return;}
      $('atl-lookup-message').textContent=result.message || (result.parties.length?'Choose your party below.':'No matching RSVP found. Try another name, email address, or phone number.');
      result.parties.forEach(function(match){
        var choice=document.createElement('button');choice.type='button';choice.textContent=match.name+' · '+match.guests+(match.guests===1?' attendee':' attendees');
        choice.addEventListener('click',function(){openParty(match);});$('atl-lookup-results').appendChild(choice);
      });
    } catch(e){$('atl-lookup-message').textContent=e.message;} finally {button.disabled=false;}
  });
  $('atl-attendees').addEventListener('input',function(e){
    var field=e.target.dataset.field;if(!field)return;
    var a=state.attendees.find(function(x){return x.id===e.target.closest('.atl-attendee').dataset.id;});a[field]=e.target.value;changed(false);
  });
  $('atl-attendees').addEventListener('focusout',function(e){if(e.target.dataset.field)saveNow();});
  $('atl-attendees').addEventListener('click',function(e){
    var button=e.target.closest('[data-remove]');if(!button)return;
    state.attendees=state.attendees.filter(function(a){return a.id!==button.dataset.remove;});
    if(!state.attendees.length){state.RSVP='declined';document.querySelector('[name="atl-response"][value="declined"]').checked=true;}
    renderAttendees();changed(true);
  });
  $('atl-add-attendee').addEventListener('click',function(){
    if(state.attendees.length>=50)return;state.attendees.push(attendee());renderAttendees();changed(true);
    $('atl-attendees').lastElementChild.querySelector('input').focus();
  });
  document.querySelectorAll('[name="atl-response"]').forEach(function(radio){radio.addEventListener('change',function(){
    state.RSVP=this.value;if(this.value==='accepted'&&!state.attendees.length){state.attendees.push(attendee());renderAttendees();}changed(true);
  });});
  $('atl-save-retry').addEventListener('click',saveNow);
  $('atl-reload-party').addEventListener('click',async function(){
    // Renew the party-specific lookup grant, including after a token expires.
    try {
      var result=await api({action:'lookup',mode:'name',query:state.name});
      var match=result.parties.find(function(p){return p.id===state.id;});
      if(!match)throw new Error('Please look up your party again.');
      await openParty(match,true);
    } catch(e){status(e.message,true);}
  });
  window.addEventListener('beforeunload',function(e){if(dirty()){e.preventDefault();e.returnValue='';}});
  // Personalized email links may use one universal parameter or a named one.
  var params = new URLSearchParams(window.location.search);
  var initialQuery = ['rsvp','name','email','phone'].map(function(key){return (params.get(key)||'').trim();}).find(Boolean);
  if(initialQuery){
    $('atl-lookup-query').value=initialQuery;
    $('rsvp').scrollIntoView({behavior:'smooth',block:'start'});
    $('atl-lookup').requestSubmit();
  }
})();

/* Initialize only missing RSVP/editor fields; never reset a recorded decline.
 * node scripts/firebase/initialize_atl_editor.js [--apply --backup /absolute/path.json]
 */
const fs=require('fs');
const f=require('./firestore_rest');
const {attendeeSlots}=require('../../api/_lib/atl_rsvp');
async function run(){
 const sa=f.loadServiceAccount();
 if(sa.project_id!==f.PROJECT_ID)throw Error('Wrong Firebase project');
 const token=await f.getAccessToken(sa);
 async function list(collection){let rows=[],page='';do{const r=await f.httpsRequest(`${f.FIRESTORE_BASE}/${collection}?pageSize=300`+(page?'&pageToken='+encodeURIComponent(page):''),{method:'GET',headers:{Authorization:`Bearer ${token}`}});if(r.status!==200)throw Error('Read failed: '+collection);rows.push(...(r.body.documents||[]).map(d=>({id:d.name.split('/').pop(),updateTime:d.updateTime,data:f.fromFirestoreDoc(d)})));page=r.body.nextPageToken||'';}while(page);return rows;}
 const [parties,guests]=await Promise.all([list('atl_rsvps'),list('guests')]);
 const byId=new Map(guests.map(g=>[g.id,g.data]));const changes=[];
 for(const p of parties){
  const fields={};
  if(p.data.RSVP===undefined)fields.RSVP='accepted';
  if(!Array.isArray(p.data.attendees)){
   fields.attendees=attendeeSlots(p.data,p.id);
   const linked=(p.data.sourceGuestIds||[]).map(id=>byId.get(id)).filter(Boolean);
   for(const a of fields.attendees){
    const g=linked.find(g=>(g.displayName||`${g.firstName||''} ${g.lastName||''}`.trim()).toLowerCase()===a.name.toLowerCase());
    if(g){a.email=g.email||'';a.phone=g.phone||'';}
   }
  }
  if(Object.keys(fields).length)changes.push({id:p.id,updateTime:p.updateTime,fields});
 }
 console.log(JSON.stringify({parties:parties.length,changes:changes.length,defaultAccepted:changes.filter(c=>c.fields.RSVP).length,attendeeSlots:changes.reduce((n,c)=>n+(c.fields.attendees||[]).length,0)}));
 if(!process.argv.includes('--apply'))return;
 const arg=process.argv.indexOf('--backup');const backup=process.argv[arg+1];const path=require('path');
 if(arg<0||!backup||!path.isAbsolute(backup)||path.resolve(backup).startsWith(path.resolve(__dirname,'../..')+'/'))throw Error('Supply --backup outside the website');
 fs.writeFileSync(backup,JSON.stringify({at:new Date().toISOString(),parties,changes},null,2),{flag:'wx',mode:0o600});
 if(!changes.length)return;
 if(changes.length>500)throw Error('Too many changes for one atomic migration');
 const writes=changes.map(c=>({update:{name:`projects/${f.PROJECT_ID}/databases/(default)/documents/atl_rsvps/${c.id}`,fields:Object.fromEntries(Object.entries(c.fields).map(([k,v])=>[k,f.toFirestoreValue(v)]))},updateMask:{fieldPaths:Object.keys(c.fields)},currentDocument:{updateTime:c.updateTime}}));
 const r=await f.httpsRequest(`${f.FIRESTORE_BASE}:commit`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'}},JSON.stringify({writes}));if(r.status!==200)throw Error('Atomic initialization failed: '+r.status);
 const after=await list('atl_rsvps');
 for(const c of changes){const d=after.find(p=>p.id===c.id)?.data;for(const [k,v]of Object.entries(c.fields))if(JSON.stringify(d?.[k])!==JSON.stringify(v))throw Error('Verification failed for '+c.id);}
 console.log('Verified all initialized fields; existing RSVP statuses and attendee arrays preserved.');
}
run().catch(e=>{console.error(e.message);process.exitCode=1;});

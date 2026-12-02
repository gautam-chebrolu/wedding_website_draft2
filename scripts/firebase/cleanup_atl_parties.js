/* Review/merge clearly duplicated Atlanta parties and expand explicitly combined names.
 * Dry run by default; --apply --backup /absolute/path/outside-the-website.json
 */
const fs=require('fs'),path=require('path'),crypto=require('crypto'),assert=require('node:assert/strict');
const f=require('./firestore_rest');const {isDeepStrictEqual:eq}=require('node:util');
const norm=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]/g,'');
const phone=s=>{let n=String(s||'').replace(/\D/g,'');return n.length===11&&n[0]==='1'?n.slice(1):n;};
function unique(values,key=norm){return [...new Map(values.filter(Boolean).map(v=>[key(v),v])).values()];}
function splitName(name){
 const parts=String(name||'').split(/\s*(?:\band\b|&)\s*/i).filter(Boolean);
 if(parts.length<2)return [name||''];
 const words=parts.map(p=>p.trim().split(/\s+/));
 const full=words.filter(w=>w.length>1);
 const surnames=unique(full.map(w=>w[w.length-1]));
 return words.map(w=>w.length===1&&surnames.length===1?w[0]+' '+surnames[0]:w.join(' '));
}
function contacts(d,k){return unique([d[k],...(d[k+'s']||[]),...(d.attendees||[]).map(a=>a[k])],k==='phone'?phone:s=>s.toLowerCase());}
function sameParty(a,b){
 const namesA=splitName(a.name).map(norm),namesB=splitName(b.name).map(norm);
 const overlap=namesA.some(n=>namesB.includes(n));
 const shared=k=>contacts(a,k).some(v=>contacts(b,k).some(w=>(k==='phone'?phone(v)===phone(w):v.toLowerCase()===w.toLowerCase())));
 return overlap&&(shared('email')||shared('phone'));
}
function plan(docs){
 const parent=docs.map((_,i)=>i);const find=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
 for(let i=0;i<docs.length;i++)for(let j=0;j<i;j++)if(sameParty(docs[i].data,docs[j].data))parent[find(j)]=find(i);
 const clusters=new Map();docs.forEach((d,i)=>{const root=find(i);if(!clusters.has(root))clusters.set(root,[]);clusters.get(root).push(d);});
 const changes=[],deletes=[],merges=[],expanded=[];
 for(const records of clusters.values()){
  records.sort((a,b)=>(b.data.guests||0)-(a.data.guests||0)||splitName(b.data.name).length-splitName(a.data.name).length||a.id.localeCompare(b.id));
  const keep=records[0],d=keep.data;const people=[];
  for(const r of records){
   for(const a of r.data.attendees||[]){
    if(!a.name)continue;
    const names=splitName(a.name);
    for(let i=0;i<names.length;i++){
     const candidate={id:i===0?a.id:crypto.randomUUID(),name:names[i],email:i===0?a.email||'':'',phone:i===0?a.phone||'':''};
     const existing=people.find(p=>norm(p.name)===norm(candidate.name));
     if(existing){if(!existing.email)existing.email=candidate.email;if(!existing.phone)existing.phone=candidate.phone;}
     else people.push(candidate);
    }
   }
  }
  const allEmails=unique(records.flatMap(r=>contacts(r.data,'email')),s=>s.toLowerCase());
  const allPhones=unique(records.flatMap(r=>contacts(r.data,'phone')),phone);
  const count=Math.max(people.length,...records.map(r=>Math.max(Number(r.data.guests)||0,(r.data.attendees||[]).length)));
  const blanks=(d.attendees||[]).filter(a=>!a.name).map(a=>({...a}));
  while(people.length<count)people.push(blanks.shift()||{id:crypto.randomUUID(),name:'',email:'',phone:''});
  for(const [key,values,keyfn]of [['email',allEmails,s=>s.toLowerCase()],['phone',allPhones,phone]]){
   if(values.length===1){people.forEach((p,i)=>p[key]=i===0?values[0]:'');}
   else{
    const seen=new Set();for(const p of people){if(!p[key])continue;const k=keyfn(p[key]);if(seen.has(k))p[key]='';else seen.add(k);}
   }
  }
  // Keep IDs stable and unique, including when an existing blank becomes a named attendee.
  const ids=new Set();for(const p of people){if(ids.has(p.id))p.id=crypto.randomUUID();ids.add(p.id);}
  let fields={attendees:people,attendeeNames:people.map(p=>p.name).filter(Boolean),guests:count};
  if(records.length>1){
   const latest=[...records].sort((a,b)=>String(b.data.rsvpUpdatedAt||'').localeCompare(String(a.data.rsvpUpdatedAt||'')))[0];
   Object.assign(fields,{emails:allEmails,phones:allPhones,email:d.email||allEmails[0]||'',phone:d.phone||allPhones[0]||'',
    RSVP:latest.data.RSVP||'accepted',
    sourceGuestIds:unique(records.flatMap(r=>r.data.sourceGuestIds||[]),x=>x),sourcePartyIds:unique(records.flatMap(r=>r.data.sourcePartyIds||[]),x=>x),
    groups:unique(records.flatMap(r=>r.data.groups||[])),nameAliases:unique(records.flatMap(r=>[r.data.name,...(r.data.nameAliases||[])])),
    mergedDocumentIds:unique(records.flatMap(r=>[...(r.data.mergedDocumentIds||[]),...(r.id===keep.id?[]:[r.id])]),x=>x),
    mergedSources:unique(records.flatMap(r=>[r.data.source,...(r.data.mergedSources||[])])),mergeUpdatedAt:new Date().toISOString()});
   deletes.push(...records.slice(1));merges.push({keep:keep.id,names:records.map(r=>r.data.name),counts:records.map(r=>r.data.guests),count});
  }
  if((d.attendees||[]).some(a=>splitName(a.name).length>1))expanded.push({party:d.name,names:people.map(p=>p.name),count});
  fields=Object.fromEntries(Object.entries(fields).filter(([k,v])=>!eq(d[k],v)));
  if(Object.keys(fields).length)changes.push({id:keep.id,updateTime:keep.updateTime,fields});
 }
 return {changes,deletes,merges,expanded};
}
async function run(){
 const sa=f.loadServiceAccount();if(sa.project_id!==f.PROJECT_ID)throw Error('Wrong Firebase project');const token=await f.getAccessToken(sa);
 async function list(){let docs=[],page='';do{const r=await f.httpsRequest(`${f.FIRESTORE_BASE}/atl_rsvps?pageSize=300`+(page?'&pageToken='+encodeURIComponent(page):''),{method:'GET',headers:{Authorization:`Bearer ${token}`}});if(r.status!==200)throw Error('Read failed '+r.status);docs.push(...(r.body.documents||[]).map(d=>({id:d.name.split('/').pop(),updateTime:d.updateTime,data:f.fromFirestoreDoc(d)})));page=r.body.nextPageToken||'';}while(page);return docs;}
 const before=await list(),p=plan(before);console.log(JSON.stringify({inspected:before.length,updates:p.changes.length,duplicatesRemoved:p.deletes.length,merges:p.merges,expanded:p.expanded},null,2));
 if(!process.argv.includes('--apply'))return;
 const i=process.argv.indexOf('--backup'),backup=process.argv[i+1];if(i<0||!backup||!path.isAbsolute(backup)||path.resolve(backup).startsWith(path.resolve(__dirname,'../..')+'/'))throw Error('Supply backup outside website');
 fs.writeFileSync(backup,JSON.stringify({at:new Date().toISOString(),before,plan:p},null,2),{flag:'wx',mode:0o600});
 const writes=p.changes.map(c=>({update:{name:`projects/${f.PROJECT_ID}/databases/(default)/documents/atl_rsvps/${c.id}`,fields:Object.fromEntries(Object.entries(c.fields).map(([k,v])=>[k,f.toFirestoreValue(v)]))},updateMask:{fieldPaths:Object.keys(c.fields)},currentDocument:{updateTime:c.updateTime}}));
 writes.push(...p.deletes.map(d=>({delete:`projects/${f.PROJECT_ID}/databases/(default)/documents/atl_rsvps/${d.id}`,currentDocument:{updateTime:d.updateTime}})));
 if(!writes.length)return;if(writes.length>500)throw Error('Too many writes');
 const result=await f.httpsRequest(`${f.FIRESTORE_BASE}:commit`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'}},JSON.stringify({writes}));if(result.status!==200)throw Error('Atomic cleanup failed '+result.status);
 const after=await list();assert.equal(after.length,before.length-p.deletes.length);
 for(const c of p.changes)assert.deepEqual(after.find(d=>d.id===c.id).data,{...before.find(d=>d.id===c.id).data,...c.fields});
 assert.equal(plan(after).changes.length,0,'Rerun should not modify cleaned records');
 for(const d of after){assert.equal(d.data.attendees.length,d.data.guests);assert.equal(new Set(d.data.attendees.map(a=>a.id)).size,d.data.guests);}
 console.log(`Verified ${after.length} unique party records; ${p.deletes.length} redundant documents removed. Backup retained; rerun makes no changes.`);
}
if(require.main===module)run().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={splitName,sameParty,plan};

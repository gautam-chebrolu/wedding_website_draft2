/* Normalize display names only. Defaults to dry run.
 * --apply --backup /absolute/path/outside-the-website.json
 * Does not alter document IDs, source-party IDs, contacts, RSVPs or headcounts.
 */
const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const f=require('./firestore_rest');
const connectors=new Set(['and','of','the','de','da','del','van','von']);
function normalizeName(name){
 if(typeof name!=='string')return name;
 let index=0;
 return name.replace(/\p{L}[\p{L}\p{M}]*/gu,word=>{
  const first=index++===0,lower=word.toLocaleLowerCase('en-US');
  if(!first&&connectors.has(lower))return lower;
  // Keep compact initials (e.g. LN) and existing mixed-case proper names.
  if(word.length<=2&&word===word.toLocaleUpperCase('en-US'))return word;
  const capitalized=/^\p{Lu}/u.test(word);
  if(capitalized&&word!==word.toLocaleUpperCase('en-US'))return word;
  return lower.charAt(0).toLocaleUpperCase('en-US')+lower.slice(1);
 });
}
function changedFields(d){
 const fields={};
 for(const k of ['name','firstName','lastName','group','groupName']){
  if(typeof d[k]==='string'&&normalizeName(d[k])!==d[k])fields[k]=normalizeName(d[k]);
 }
 if(typeof d.party==='string'&&!/^(person-invitee-|individual:|[a-f0-9]{8}-[a-f0-9]{4}-)/i.test(d.party)&&normalizeName(d.party)!==d.party)fields.party=normalizeName(d.party);
 for(const k of ['groups','attendeeNames']){
  if(Array.isArray(d[k])){const v=d[k].map(normalizeName);if(!require('node:util').isDeepStrictEqual(v,d[k]))fields[k]=v;}
 }
 if(Array.isArray(d.attendees)){
  const v=d.attendees.map(a=>({...a,...(typeof a.name==='string'?{name:normalizeName(a.name)}:{})}));
  if(!require('node:util').isDeepStrictEqual(v,d.attendees))fields.attendees=v;
 }
 return fields;
}
async function run(){
 const sa=f.loadServiceAccount();if(sa.project_id!==f.PROJECT_ID)throw Error('Wrong Firebase project');
 const token=await f.getAccessToken(sa);
 async function list(){const docs=[];let page='';do{const r=await f.httpsRequest(`${f.FIRESTORE_BASE}/atl_rsvps?pageSize=300`+(page?'&pageToken='+encodeURIComponent(page):''),{method:'GET',headers:{Authorization:`Bearer ${token}`}});if(r.status!==200)throw Error('Atlanta read failed: '+r.status);docs.push(...(r.body.documents||[]).map(d=>({id:d.name.split('/').pop(),updateTime:d.updateTime,data:f.fromFirestoreDoc(d)})));page=r.body.nextPageToken||'';}while(page);return docs;}
 const before=await list();const changes=before.map(d=>({...d,fields:changedFields(d.data)})).filter(c=>Object.keys(c.fields).length);
 const counts={};for(const c of changes)for(const k of Object.keys(c.fields))counts[k]=(counts[k]||0)+1;
 console.log(JSON.stringify({inspected:before.length,documentsToUpdate:changes.length,fields:counts}));
 if(!process.argv.includes('--apply'))return;
 const i=process.argv.indexOf('--backup'),backup=process.argv[i+1];
 if(i<0||!backup||!path.isAbsolute(backup)||path.resolve(backup).startsWith(path.resolve(__dirname,'../..')+'/'))throw Error('Supply an absolute backup path outside the website');
 fs.writeFileSync(backup,JSON.stringify({at:new Date().toISOString(),before,changes},null,2),{mode:0o600,flag:'wx'});
 if(!changes.length)return;if(changes.length>500)throw Error('Too many changes for one atomic commit');
 const writes=changes.map(c=>({update:{name:`projects/${f.PROJECT_ID}/databases/(default)/documents/atl_rsvps/${c.id}`,fields:Object.fromEntries(Object.entries(c.fields).map(([k,v])=>[k,f.toFirestoreValue(v)]))},updateMask:{fieldPaths:Object.keys(c.fields)},currentDocument:{updateTime:c.updateTime}}));
 const result=await f.httpsRequest(`${f.FIRESTORE_BASE}:commit`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'}},JSON.stringify({writes}));if(result.status!==200)throw Error('Atomic capitalization update failed: '+result.status);
 const after=await list();
 for(const c of changes){const actual=after.find(d=>d.id===c.id);assert(actual,'Missing party after update');assert.deepEqual(actual.data,{...c.data,...c.fields});}
 assert(after.every(d=>Object.keys(changedFields(d.data)).length===0),'Some names still need normalization');
 console.log(`Verified ${changes.length} updated documents. Other fields unchanged; rerun makes no changes.`);
}
if(require.main===module)run().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={normalizeName,changedFields};

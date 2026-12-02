const crypto = require('crypto');
const { BASE, getToken, loadServiceAccount, toValue } = require('./firestore_admin');

function fromValue(v) {
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromValue);
  if ('mapValue' in v) return Object.fromEntries(Object.entries(v.mapValue.fields || {}).map(([k,x]) => [k,fromValue(x)]));
  if ('integerValue' in v) return Number(v.integerValue);
  return v.stringValue ?? v.booleanValue ?? v.doubleValue ?? null;
}
function decode(doc) {
  return { id:doc.name.split('/').pop(), version:doc.updateTime,
    data:Object.fromEntries(Object.entries(doc.fields || {}).map(([k,v]) => [k,fromValue(v)])) };
}
async function request(path, options = {}) {
  const token = await getToken();
  const res = await fetch(BASE + path, { ...options, headers:{ 'Content-Type':'application/json', Authorization:`Bearer ${token}` } });
  if (!res.ok) {
    const err = new Error('Could not access Atlanta RSVP records.');
    err.status = res.status === 404 ? 404 : (res.status === 409 || res.status === 400 && (await res.text()).includes('FAILED_PRECONDITION')) ? 409 : 503;
    throw err;
  }
  return res.json();
}
async function listParties() {
  const docs = []; let page = '';
  do {
    const res = await request('/atl_rsvps?pageSize=300' + (page ? '&pageToken='+encodeURIComponent(page) : ''));
    docs.push(...(res.documents || []).map(decode)); page = res.nextPageToken || '';
  } while (page);
  return docs;
}
async function getParty(id) { return decode(await request('/atl_rsvps/' + encodeURIComponent(id))); }
async function saveParty(id, version, fields) {
  const mask = Object.keys(fields).map(k=>'updateMask.fieldPaths='+encodeURIComponent(k)).join('&');
  return decode(await request('/atl_rsvps/'+encodeURIComponent(id)+'?'+mask+'&currentDocument.updateTime='+encodeURIComponent(version), {
    method:'PATCH', body:JSON.stringify({fields:Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,toValue(v)]))})
  }));
}
const normalizeName = value => String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
function phoneKey(value) {
  const digits = String(value || '').replace(/\D/g,'');
  return digits.length === 11 && digits[0] === '1' ? digits.slice(1) : digits;
}
function lookupMode(query) {
  if (query.includes('@')) return 'email';
  if (/^[+\d\s().-]+$/.test(query) && /\d/.test(query)) return 'phone';
  return 'name';
}
function matches(d, query, mode) {
  const attendees = d.attendees || [];
  if (mode === 'email') return [d.email,...(d.emails || []),...attendees.map(a=>a.email)].some(x=>x && x.trim().toLowerCase() === query.trim().toLowerCase());
  if (mode === 'phone') return [d.phone,...(d.phones || []),...attendees.map(a=>a.phone)].some(x=>x && phoneKey(x) === phoneKey(query));
  const q = normalizeName(query).split(' ').filter(Boolean);
  return [d.name,d.party,...(d.attendeeNames || []),...attendees.map(a=>a.name)].some(x=>{
    const candidate = normalizeName(x); return q.every(word=>candidate.includes(word));
  });
}
function attendeeSlots(d, docId) {
  if (Array.isArray(d.attendees)) return d.attendees;
  const names = d.attendeeNames?.length ? d.attendeeNames : [d.name || ''];
  return Array.from({length:Math.max(Number(d.guests) || 1,names.length)},(_,i)=>({
    id:`${docId}-${i}`, name:names[i] || '', email:i===0 ? d.email || '' : '', phone:i===0 ? d.phone || '' : ''
  }));
}
function publicParty(doc) {
  return {id:doc.id, name:doc.data.name || doc.data.party || 'Your party', version:doc.version,
    RSVP:doc.data.RSVP === 'declined' ? 'declined' : 'accepted', attendees:attendeeSlots(doc.data,doc.id)};
}
// A lookup grants access to that party only, for two hours; no database credentials reach the browser.
function tokenKey() { return crypto.createHash('sha256').update(loadServiceAccount().private_key).digest(); }
function issueToken(id) {
  const payload = Buffer.from(JSON.stringify({id,exp:Date.now()+2*60*60*1000})).toString('base64url');
  return payload+'.'+crypto.createHmac('sha256',tokenKey()).update(payload).digest('base64url');
}
function verifyToken(token, id) {
  if (typeof token !== 'string' || token.length > 2048) return false;
  const [payload,mac] = token.split('.');
  if (!payload || !mac) return false;
  const expected = crypto.createHmac('sha256',tokenKey()).update(payload).digest('base64url');
  if (mac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(mac),Buffer.from(expected))) return false;
  try { const d=JSON.parse(Buffer.from(payload,'base64url')); return d.id===id && d.exp>Date.now(); } catch { return false; }
}
function validateEdit(body) {
  if (!['accepted','declined'].includes(body.RSVP)) throw Error('Choose accepted or declined.');
  if (!Array.isArray(body.attendees) || body.attendees.length > 50 || body.RSVP==='accepted' && body.attendees.length===0) throw Error('An accepted party needs at least one attendee slot (maximum 50).');
  const ids = new Set();
  const attendees = body.attendees.map(a=>{
    if (!a || typeof a.id !== 'string' || !/^[a-zA-Z0-9_-]{1,180}$/.test(a.id) || ids.has(a.id)) throw Error('Invalid attendee ID. Please reload the party.');
    ids.add(a.id);
    const out = {id:a.id};
    for (const [key,max] of [['name',160],['email',254],['phone',40]]) {
      if (typeof a[key] !== 'string' || a[key].length > max) throw Error(`Please check the attendee ${key}.`);
      out[key]=a[key].trim();
    }
    // Blank slots are intentional. Partial contact edits remain local until complete.
    if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw Error('Enter a complete email address or leave it blank.');
    if (out.phone && (phoneKey(out.phone).length < 7 || phoneKey(out.phone).length > 15)) throw Error('Enter a complete phone number or leave it blank.');
    return out;
  });
  const distinct = values => [...new Set(values.filter(Boolean))];
  const emails = distinct(attendees.map(a=>a.email.toLowerCase()));
  const phones = distinct(attendees.map(a=>a.phone));
  return {RSVP:body.RSVP,attendees,guests:attendees.length,attendeeNames:attendees.map(a=>a.name).filter(Boolean),
    emails,phones,email:emails[0] || '',phone:phones[0] || '',rsvpUpdatedAt:new Date().toISOString()};
}
module.exports = {listParties,getParty,saveParty,matches,lookupMode,publicParty,attendeeSlots,issueToken,verifyToken,validateEdit};

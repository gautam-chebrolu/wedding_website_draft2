/* One-time, additive migration of accepted Atlanta guests into party RSVPs.
 * Defaults to a dry run. --apply requires --backup /path/outside-the-site.json.
 * Existing RSVP fields are preserved; writes use optimistic preconditions.
 */
const fs = require('fs');
const crypto = require('crypto');
const f = require('./firestore_rest');
const EVENT = 'Atlanta Reception';
const norm = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const unique = values => [...new Map(values.filter(Boolean).map(v => [String(v).trim().toLowerCase(), String(v).trim()])).values()];
const fullName = d => d.displayName || `${d.firstName || ''} ${d.lastName || ''}`.trim();

function planMigration(guests, atl, now = new Date().toISOString()) {
  const parties = new Map();
  for (const guest of guests) {
    const d = guest.data;
    if (!(d.events || []).includes(EVENT) || (d.rsvp || {})[EVENT] !== 'accepted') continue;
    const key = String(d.party || '').trim() || `individual:${guest.id}`;
    if (!parties.has(key)) parties.set(key, []);
    parties.get(key).push(guest);
  }
  const changes = [];
  const used = new Set();
  for (const [party, members] of parties) {
    members.sort((a, b) => a.id.localeCompare(b.id));
    const ids = members.map(m => m.id);
    const id = 'guest_party_' + crypto.createHash('sha256').update(party).digest('hex').slice(0, 24);
    const matches = atl.filter(r => r.id === id || (r.data.sourcePartyIds || []).includes(party)
      || (r.data.sourceGuestIds || []).some(x => ids.includes(x))
      // Explicit household match confirmed by the organizer in this session.
      || (party === 'Atluri Family' && norm(r.data.name) === 'sivanagamalleswariatluri')
      || members.some(m => norm(fullName(m.data)) === norm(r.data.name)));
    if (matches.length > 1) throw Error(`Ambiguous existing Atlanta records for party ${party}`);
    const existing = matches[0];
    if (existing && used.has(existing.id)) throw Error('Two source parties match the same Atlanta RSVP');
    if (existing) used.add(existing.id);
    const before = existing?.data || {};
    const names = unique([...(before.attendeeNames || []), ...members.map(m => fullName(m.data))]);
    const emails = unique([before.email, ...(before.emails || []), ...members.map(m => m.data.email)]);
    const phones = unique([before.phone, ...(before.phones || []), ...members.map(m => m.data.phone)]);
    const sourceGuestIds = unique([...(before.sourceGuestIds || []), ...ids]).sort();
    const groups = unique([...(before.groups || []), ...members.map(m => m.data.groupName)]);
    const data = {
      name: before.name || (/^(person-invitee-|cad1b238-|individual:)/.test(party) ? `${fullName(members[0].data)} party` : party),
      guests: Math.max(Number(before.guests) || 0, sourceGuestIds.length),
      phone: before.phone || phones[0] || '', email: before.email || emails[0] || '',
      timestamp: before.timestamp || now,
      party: before.party || party, attendeeNames: names, emails, phones, groups,
      sourceGuestIds, sourcePartyIds: unique([...(before.sourcePartyIds || []), party]),
      source: before.source || (existing ? 'atl-signup' : 'guest-roster-backfill'),
    };
    const fields = Object.fromEntries(Object.entries(data).filter(([k,v]) => JSON.stringify(before[k]) !== JSON.stringify(v)));
    if (Object.keys(fields).length) changes.push({id: existing?.id || id, existing, fields, party, attendeeCount: members.length});
  }
  return {changes, partyCount: parties.size, attendeeCount: [...parties.values()].reduce((n,m) => n+m.length,0)};
}

async function readCollection(collection) {
  const docs = []; let page = '';
  do {
    const res = await f.httpsRequest(`${f.FIRESTORE_BASE}/${collection}?pageSize=300${page ? '&pageToken='+encodeURIComponent(page) : ''}`, {method:'GET'});
    if (res.status !== 200) throw Error(`${collection}: HTTP ${res.status}`);
    for (const doc of res.body.documents || []) docs.push({id:doc.name.split('/').pop(), updateTime:doc.updateTime, data:f.fromFirestoreDoc(doc)});
    page = res.body.nextPageToken || '';
  } while (page);
  return docs;
}

async function main() {
  const args = process.argv.slice(2);
  const [guests, atl] = await Promise.all([readCollection('guests'), readCollection('atl_rsvps')]);
  const plan = planMigration(guests, atl);
  console.log(JSON.stringify({acceptedPeople:plan.attendeeCount,parties:plan.partyCount,create:plan.changes.filter(x=>!x.existing).length,update:plan.changes.filter(x=>x.existing).length}));
  if (!args.includes('--apply')) return;
  const backup = args[args.indexOf('--backup') + 1];
  if (!args.includes('--backup') || !backup || !require('path').isAbsolute(backup)) throw Error('--backup requires an absolute path outside the website');
  if (require('path').resolve(backup).startsWith(require('path').resolve(__dirname,'../..') + '/')) throw Error('Backup must be outside the deployed website');
  fs.writeFileSync(backup, JSON.stringify({retrievedAt:new Date().toISOString(),guests,atl,plan},null,2), {mode:0o600,flag:'wx'});
  if (!plan.changes.length) return;
  const writes = plan.changes.map(c => ({
    update: {name:`projects/${f.PROJECT_ID}/databases/(default)/documents/atl_rsvps/${c.id}`,
      fields:Object.fromEntries(Object.entries(c.fields).map(([k,v])=>[k,f.toFirestoreValue(v)]))},
    ...(c.existing ? {updateMask:{fieldPaths:Object.keys(c.fields)}} : {}),
    currentDocument:c.existing ? {updateTime:c.existing.updateTime} : {exists:false},
  }));
  let account;
  if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    const raw = process.env.FIREBASE_SERVICE_ACCOUNT.trim();
    account = JSON.parse(raw.startsWith('{') ? raw : Buffer.from(raw,'base64').toString('utf8'));
  } else {
    const accountPath = process.env.GOOGLE_APPLICATION_CREDENTIALS || f.SERVICE_ACCOUNT_PATH;
    if (!fs.existsSync(accountPath)) throw Error('Authenticated writes require service-account-key.json or FIREBASE_SERVICE_ACCOUNT. No database changes made.');
    account = JSON.parse(fs.readFileSync(accountPath,'utf8'));
  }
  if (account.project_id !== f.PROJECT_ID) throw Error('Service account belongs to a different Firebase project');
  const token = await f.getAccessToken(account);
  const res = await f.httpsRequest(`${f.FIRESTORE_BASE}:commit`, {method:'POST',headers:{'Content-Type':'application/json','Authorization':`Bearer ${token}`}},JSON.stringify({writes}));
  if (res.status !== 200) throw Error(`Atomic commit failed: HTTP ${res.status} ${JSON.stringify(res.body).slice(0,250)}`);
  const after = await readCollection('atl_rsvps');
  for (const change of plan.changes) {
    const doc = after.find(x=>x.id===change.id);
    for (const [k,v] of Object.entries(change.fields)) if (JSON.stringify(doc?.data[k])!==JSON.stringify(v)) throw Error(`Verification failed: ${change.id}/${k}`);
  }
  if (planMigration(guests,after).changes.length) throw Error('Rerun would change data unexpectedly');
  console.log(`Verified ${plan.changes.length} party writes; ${after.length} Atlanta records. Rerun makes no changes.`);
}
if (require.main === module) main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports = {planMigration};

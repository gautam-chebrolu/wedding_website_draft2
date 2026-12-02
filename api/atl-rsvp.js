const {readJson,sendJson,sameOrigin,clientIp,rateLimiter} = require('./_lib/http');
const atl = require('./_lib/atl_rsvp');
const allowLookup = rateLimiter({limit:40,windowMs:10*60*1000});

module.exports = async function handler(req,res) {
  if (req.method !== 'POST') {res.setHeader('Allow','POST');return sendJson(res,405,{error:'Method not allowed'});}
  if (!sameOrigin(req)) return sendJson(res,403,{error:'Please use the RSVP form on this website.'});
  const body = await readJson(req);
  if (!body || !['lookup','open','save'].includes(body.action)) return sendJson(res,400,{error:'Invalid request.'});
  try {
    if (body.action === 'lookup') {
      if (!allowLookup(clientIp(req))) return sendJson(res,429,{error:'Please wait a few minutes before searching again.'});
      const query = typeof body.query === 'string' ? body.query.trim() : '';
      const mode = !body.mode || body.mode === 'auto' ? atl.lookupMode(query) : body.mode;
      if (!['name','email','phone'].includes(mode) || query.length < 3 || query.length > 254 || mode==='phone' && query.replace(/\D/g,'').length<7) return sendJson(res,400,{error:'Enter a name, complete email address, or phone number.'});
      const found = (await atl.listParties()).filter(d=>atl.matches(d.data,query,mode));
      if (found.length > 15) return sendJson(res,200,{parties:[],message:'Several parties match. Please enter a full name, email, or phone number.'});
      return sendJson(res,200,{parties:found.map(d=>({id:d.id,name:d.data.name || d.data.party || 'Your party',guests:d.data.guests || 1,token:atl.issueToken(d.id)}))});
    }
    if (typeof body.id !== 'string' || !/^[a-zA-Z0-9_-]{1,180}$/.test(body.id) || !atl.verifyToken(body.token,body.id)) return sendJson(res,403,{error:'Your lookup has expired. Please look up your party again.'});
    if (body.action === 'open') return sendJson(res,200,{party:atl.publicParty(await atl.getParty(body.id))});
    let fields;
    try {fields=atl.validateEdit(body);} catch(e) {return sendJson(res,400,{error:e.message});}
    if (typeof body.version !== 'string' || !body.version) return sendJson(res,400,{error:'Please reload your party before editing.'});
    return sendJson(res,200,{party:atl.publicParty(await atl.saveParty(body.id,body.version,fields))});
  } catch(e) {
    const status=e.status || 503;
    return sendJson(res,status,{error:status===409 ? 'This RSVP changed elsewhere. Reload your party before making more changes.' : status===404 ? 'This party could not be found. Please search again.' : 'RSVP changes are temporarily unavailable. Please try again shortly.'});
  }
};

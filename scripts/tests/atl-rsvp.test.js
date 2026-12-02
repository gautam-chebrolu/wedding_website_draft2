const {test}=require('node:test');const assert=require('node:assert/strict');
const {matches,lookupMode,attendeeSlots,validateEdit}=require('../../api/_lib/atl_rsvp');
const blank=(id='slot-1')=>({id,name:'',email:'',phone:''});
test('a single lookup field detects email, formatted phones, and party names',()=>{
 for(const value of ['guest@example.org','guest+atl@example.org'])assert.equal(lookupMode(value),'email');
 for(const value of ['+1 (706) 555-0123','706.555.0123','7065550123'])assert.equal(lookupMode(value),'phone');
 for(const value of ['Example Family','José Example','Family 2'])assert.equal(lookupMode(value),'name');
});
test('lookup handles names, parties, edited attendees and US phone formats',()=>{
 const d={name:'Example Party',party:'Example Household',email:'OLD@example.org',phone:'+1 (706) 555-0123',attendees:[{name:'José Example',email:'new@example.org',phone:'4045550123'}]};
 assert(matches(d,'example household','name'));assert(matches(d,'Jose Example','name'));
 assert(matches(d,' NEW@EXAMPLE.ORG ','email'));assert(matches(d,'706-555-0123','phone'));
 assert(matches(d,'4045550123','phone'));assert(!matches(d,'5550123','phone'));assert(!matches(d,'new@','email'));
});
test('legacy parties get exactly their group size in editable slots',()=>{
 const slots=attendeeSlots({name:'One Representative',guests:4,email:'one@example.org'},'party');
 assert.equal(slots.length,4);assert.equal(slots[0].name,'One Representative');assert.equal(slots[0].email,'one@example.org');assert.equal(slots[1].name,'');
 assert.equal(new Set(slots.map(a=>a.id)).size,4);
});
test('imported names are retained and existing empty attendee lists are respected',()=>{
 assert.equal(attendeeSlots({attendeeNames:['A','B'],guests:3},'party')[1].name,'B');
 assert.deepEqual(attendeeSlots({attendees:[],guests:2},'party'),[]);
});
test('only intended Atlanta fields are editable and blank slots count',()=>{
 const out=validateEdit({RSVP:'accepted',attendees:[{id:'one',name:' Name ',email:'A@example.org',phone:'7065550123'},blank('two')],sourceGuestIds:['overwrite'],source:'overwrite',name:'overwrite'});
 assert.equal(out.guests,2);assert.equal(out.attendees[0].name,'Name');assert.deepEqual(out.attendeeNames,['Name']);assert.deepEqual(out.emails,['a@example.org']);assert(!('sourceGuestIds' in out));assert(!('source' in out));assert(!('name' in out));
});
test('declining keeps attendees; zero-slot party is valid only if declined',()=>{
 assert.equal(validateEdit({RSVP:'declined',attendees:[blank()]}).guests,1);
 assert.equal(validateEdit({RSVP:'declined',attendees:[]}).guests,0);
 assert.throws(()=>validateEdit({RSVP:'accepted',attendees:[]}));
});
test('invalid status, partial contact info and duplicate IDs are rejected',()=>{
 for(const body of [{RSVP:'maybe',attendees:[blank()]},{RSVP:'accepted',attendees:[{...blank(),email:'partial@'}]},{RSVP:'accepted',attendees:[{...blank(),phone:'123'}]},{RSVP:'accepted',attendees:[blank(),blank()]}])assert.throws(()=>validateEdit(body));
});

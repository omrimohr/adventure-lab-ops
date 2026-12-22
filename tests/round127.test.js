// Round 127: Actualizar and the scheduled readings use FareHarbor's official connection; FH lector is the fallback
const assert=require('assert');const {loadNew,fakeSpreadsheet,fakeEnv,J,test}=require('./lib');
const U='/api/v1/companies/x/',AV='-66234931';
const booking=pk=>({pk:Number(pk),is_cancelled:false,availability:{uri:U+'items/258806/availabilities/'+AV+'/',pk:Number(AV),start_at:'2026-12-22T09:30:00',headline:''},
  custom_field_values:[],resource_uses:[{uri:U+'ru/1/',pk:1}],
  customers:[{pk:7,checkin_status:{uri:U+'checkin-statuses/97161/'},customer_type_rate:{uri:U+'ctr/1/',pk:1,customer_prototype:{uri:U+'cp/1/',pk:1,customer_type:{uri:U+'customer-types/1331886/',pk:1331886,singular:'OPS · Salida'}}},
    custom_field_values:[{custom_field_instance:{uri:U+'cfi/1/',pk:1,custom_field:{uri:U+'custom-fields/2012971/',pk:2012971,name:'Gasolina (litros)'}},value:22362659,display_value:'20'}],
    resource_uses:[{uri:U+'ru/1/',pk:1,use_count:1,resource_requirement:{uri:U+'rr/1/',resource:{uri:U+'resources/309960/',pk:309960,name:'El Cormoran'}}}]}]});
const EXT={pk:564526,username:'capitanexterno',name:'Capitan Externo'},ROL={pk:18184,short_name:'Capitan'};
const FULL={1:{pk:1,user:{pk:2,username:'abraham',name:'Abraham'},role:ROL,note:''},2:{pk:2,user:EXT,role:ROL,note:'A 3000'},3:{pk:3,user:EXT,role:ROL,note:'B 2700'}};
function setup(o){ // o: bad(booking pk, try) → http code; lector: true
  const ss=fakeSpreadsheet(),env=fakeEnv(ss),sent=[],tries={},props=env.PropertiesService.getScriptProperties();
  props.setProperty('FH_MCP_KEY','secret-key-000001'); if(o.lector){props.setProperty('FH_READER_URL','https://script.google.com/x');props.setProperty('FH_READER_KEY','k')}
  const R=(c,x)=>({getResponseCode:()=>c,getContentText:()=>typeof x==='string'?x:JSON.stringify(x),getHeaders:()=>({})});
  const ans=r=>{ if(/script\.google/.test(r.url)){sent.push('lector');const p=JSON.parse(r.payload).path;return R(200,{ok:true,data:/manifest/.test(p)?{bookings:[]}:{crew_members:[]}})}
    const m=JSON.parse(r.payload);if(m.method==='initialize')return R(200,{id:1,result:{protocolVersion:'x'}});if(!m.id)return R(202,'');
    const a=m.params.arguments,n=m.params.name;sent.push(n+(a.booking_id||a.crew_member_pk||''));
    if(n==='query_bookings_get'){const k=a.booking_id;tries[k]=(tries[k]||0)+1;const c=o.bad?o.bad(k,tries[k]):200;if(c!==200)return R(c,'')}
    const d=n==='query_bookings_get'?{booking:booking(a.booking_id)}:n==='list_availability_crew'?{crew_assignments:[FULL[1],{pk:2,user:EXT,role:null,note:'A 3000'},{pk:3,user:null,role:null,note:'B 2700'}]}:{crew_assignment:FULL[a.crew_member_pk]};
    return R(200,{id:m.id,result:{content:[{text:JSON.stringify(d)}]}})};
  env.UrlFetchApp={fetch:(u,q)=>ans(Object.assign({url:u},q)),fetchAll:l=>l.map(ans)};env.Utilities=Object.assign({},loadNew().ctx.Utilities,env.Utilities||{},{sleep:()=>{}});
  const L=loadNew(env),H=L.get('RES_HEADERS'),sh=L.get('sheet_')(ss,'Reservas',H);
  [['11','booked',AV,'2026-12-22'],['12','booked',AV,'2026-12-22'],['13','cancelled',AV,'2026-12-22'],['14','booked','99','2026-12-22'],['15','booked',AV,'2026-12-23']].forEach(x=>{const r=Array(H.length).fill('');r[0]=x[0];r[2]=x[1];r[6]=x[2];r[7]='258806';r[9]=x[3];sh.appendRow(r)});
  return {L,ss,sent,ult:()=>JSON.parse(props.getProperty('FHM_ULT'))};
}
test('round127: one departure: its active bookings, fields, boat, check-in, and every crew member with role and name',()=>{
  const x=setup({}),o=J(x.L.get('fhmLeer_')(x.ss,'2026-12-22',AV));
  assert.deepStrictEqual(o.map(b=>b.pk),['11','12']);
  assert.deepStrictEqual([o[0].av,o[0].fecha,o[0].cfc,o[0].ops,o[0].res[0].resource.pk,o[0].cust['7'].type],[AV,'2026-12-22',{7:[[2012971,'22362659','20']]},{7:[1331886,'OPS · Salida']},309960,'checked-in']);
  assert.deepStrictEqual(o[0].crew.map(c=>[c.role.short_name,c.user.name,c.note]),[['Capitan','Abraham',''],['Capitan','Capitan Externo','A 3000'],['Capitan','Capitan Externo','B 2700']]);
  assert.ok(x.sent.includes('get_availability_crew_assignment2')&&!x.sent.includes('get_availability_crew_assignment1'));
});
test('round127: official first; a passing failure is retried; a lasting one uses the backup; without backup it says so',()=>{
  const a=setup({lector:true,bad:(k,t)=>k==='12'&&t===1?429:200});assert.strictEqual(a.L.get('fhRefrescarFecha_')(a.ss,'2026-12-22',null,AV).reservas,2);
  assert.ok(!a.sent.includes('lector')&&a.ult().via==='oficial'&&a.ult().n===2);
  const b=setup({lector:true,bad:k=>k==='12'?429:200});assert.strictEqual(b.L.get('fhRefrescarFecha_')(b.ss,'2026-12-22',null,AV).ok,true);
  assert.ok(b.sent.includes('lector')&&b.ult().via==='respaldo'&&/429/.test(b.ult().err));
  const c=setup({bad:()=>500});assert.throws(()=>c.L.get('fhRefrescarFecha_')(c.ss,'2026-12-22',null,AV),/500/);assert.strictEqual(c.ult().via,'ninguna');
});
test('round127: reading is on with either connection',()=>{ const x=setup({});assert.strictEqual(x.L.get('fhReaderOn_')(),true);assert.strictEqual(x.L.get('fhLectorOn_')(),false) });

// Round 128: twice a day FareHarbor's booking count per day is compared with ours
const assert=require('assert'),fs=require('fs'),path=require('path');const {loadNew,J,test}=require('./lib');
const {ex}=loadNew(),R=(st,d)=>{const r=Array(52).fill('');r[2]=st;r[9]=d;return r};
test('round128: only days that differ; cancelled / moved bookings do not count; a day FareHarbor omits is 0',()=>{
  const rows=[{availability_start_date:'2026-12-22',booking_count:2},{availability_start_date:'2026-12-23',booking_count:3}];
  const res=[R('booked','2026-12-22'),R('booked','2026-12-22'),R('cancelled','2026-12-22'),R('booked','2026-12-23'),R('rebooked','2026-12-23'),R('booked','2026-12-24')];
  assert.deepStrictEqual(J(ex.fhmComparar_(rows,res,'2026-12-22','2026-12-25')),[['2026-12-23',3,1],['2026-12-24',0,1]]);
});
test('round128: warning text, admin only, old days drop out',()=>{
  const p=JSON.stringify({dif:[['2026-12-20',5,4],['2026-12-23',3,1],['2026-12-24',0,1]]}),a=J(ex.fhmAvisosConteo_(p,'2026-12-22'));
  assert.deepStrictEqual(a.map(x=>x.texto),['Faltan 2 reservas en la app: 23 dic (FareHarbor 3 · app 1)','Hay 1 reserva de más en la app: 24 dic (FareHarbor 0 · app 1)']);
  assert.ok(a.every(x=>x.rol==='admin'));assert.deepStrictEqual(J(ex.fhmAvisosConteo_('','2026-12-22')),[]);
});
test('round128: runs with the 22 h and 07 h readings, never while webhooks wait, and failing never breaks the reading',()=>{
  const s=fs.readFileSync(path.join(__dirname,'../apps-script/fhread.gs'),'utf8');assert.ok(/h === 22 \|\| h === 7/.test(s)&&/try \{ fhmConteo_\(ss, now\); \} catch/.test(s));
  const run=(pend,counts)=>{let k=0;const props={FH_MCP_KEY:'k'.repeat(12)};if(pend)props.REBUILD_PENDING='1';const P={getProperty:x=>props[x]||null,setProperty:(x,v)=>{props[x]=v}};
    const res=(o)=>({getResponseCode:()=>200,getContentText:()=>JSON.stringify(o),getHeaders:()=>({})});
    const A=r=>{const m=JSON.parse(r.payload);return m.method==='initialize'?res({id:1,result:{}}):!m.id?res({}):res({id:m.id,result:{content:[{text:JSON.stringify({rows:[{availability_start_date:'2026-12-23',booking_count:counts[k++]}]})}]}})};
    const L=loadNew({PropertiesService:{getScriptProperties:()=>P},UrlFetchApp:{fetch:(u,o)=>A(o),fetchAll:l=>l.map(A)}});L.ctx.Utilities.sleep=()=>{};L.ctx.readTab_=()=>[R('booked','2026-12-23')];
    return [J(L.get('fhmConteo_')({},Date.parse('2026-12-23T03:05:00Z'))),props.FHM_CONTEO&&JSON.parse(props.FHM_CONTEO)]};
  assert.deepStrictEqual(run(true,[1]),[{omitido:true},undefined]);
  assert.deepStrictEqual(run(false,[2,1])[1].dif,[]); // the webhook of a brand-new booking arrived meanwhile
  const x=run(false,[2,2])[1];assert.deepStrictEqual([x.desde,x.hasta,x.dif],['2026-12-21','2026-12-29',[['2026-12-23',2,1]]]);
});

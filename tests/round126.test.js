// Round 126: read-only test of FareHarbor's official AI connection from our server
const assert=require('assert'),fs=require('fs'),path=require('path');const {loadNew,J,test}=require('./lib');
const KEY='fhm-SECRET-token-0001',rd=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const note={type:'text',text:'This FareHarbor MCP URL stops working after January 31, 2027.'};
const U='/api/v1/companies/x/';
const booking=pk=>({pk,availability:{custom_field_instances:[{uri:U+'custom-field-instances/12511750/',pk:12511750,custom_field:{uri:U+'custom-fields/2036403/',pk:2036403,name:'Barco'}}]},custom_field_values:[],
  resource_uses:[{uri:U+'ru/1/'},{uri:U+'ru/2/'}],customers:[
  {pk:1,checkin_status:{uri:U+'checkin-statuses/97161/',pk:97161},custom_field_values:[{custom_field_instance:{uri:U+'custom-field-instances/12511750/'},value:'Flaca',display_value:'Flaca'}],resource_uses:[{uri:U+'ru/1/',use_count:1,resource_requirement:{uri:U+'rr/5/',pk:5,resource:{uri:U+'resources/309960/',pk:309960,name:'El Cormoran'}}}]},
  {pk:2,checkin_status:{uri:U+'checkin-statuses/97162/'},custom_field_values:[],resource_uses:[{uri:U+'ru/2/',use_count:1,resource_requirement:{uri:U+'rr/5/'}}]}]});
test('round126: answers as JSON or event stream; notices next to the data are skipped',()=>{
  const {ex}=loadNew(),m={jsonrpc:'2.0',id:7,result:{content:[{type:'text',text:'{"a":1}'},note]}};
  assert.deepStrictEqual(J(ex.fhmData_(ex.fhmParse_(JSON.stringify(m),7).result)),{a:1});
  assert.deepStrictEqual(J(ex.fhmData_(ex.fhmParse_('event: message\r\ndata: {"jsonrpc":"2.0","method":"x"}\r\n\r\nevent: message\r\ndata: '+JSON.stringify(m)+'\r\n\r\n',7).result)),{a:1});
  assert.strictEqual(ex.fhmParse_('<html>',7),null); assert.throws(()=>ex.fhmData_({isError:true,content:[{text:'nope'}]}),/nope/);
});
test('round126: check-in, boats and fields by FareHarbor pk (repeats are only a link), no guest data',()=>{
  const {ex}=loadNew(),b=J(ex.fhmBooking_(booking(5)));
  assert.deepStrictEqual(b,{pk:'5',n:2,ci:1,ns:1,res:{309960:['El Cormoran',2]},campos:[['2036403','Barco','Flaca']]});
});
test('round126: only the reading tools can be called',()=>{
  const {ex}=loadNew(); assert.deepStrictEqual(Object.keys(ex.FHM_TOOLS_).sort(),['get_availability_crew_assignment','list_availability_crew','query_bookings_get','query_daily_booking','query_manifest_insights']);
  assert.throws(()=>ex.fhmCall_(1,'cancel_booking',{}),/no permitida/);
  const s=rd('apps-script/fhmcp.gs'); assert.ok(!/logError_|cfgLog_/.test(s)); assert.ok(/fhmProbar: 1/.test(rd('apps-script/app.gs')));
});
function run(code,key,stored){
  const props=stored?{FH_MCP_KEY:stored}:{},rows=[],sent=[];
  const res=(c,o,h)=>({getResponseCode:()=>c,getContentText:()=>typeof o==='string'?o:JSON.stringify(o),getHeaders:()=>h||{}});
  const answer=r=>{sent.push(r);if(code!==200)return res(code,'no '+KEY);const m=JSON.parse(r.payload);if(m.method==='initialize')return res(200,{jsonrpc:'2.0',id:1,result:{protocolVersion:'2025-06-18'}},{'mcp-session-id':'S1'});if(!m.id)return res(202,'');
    const d=m.params.name==='query_manifest_insights'?{_meta:{totals:{active_bookings:50,total_pax:170}}}:m.params.name==='list_availability_crew'?{crew_assignments:[{role:{pk:1},note:''},{role:null,note:'San Arcangel (Alianza) 3000'}]}:{booking:booking(m.params.arguments.booking_id)};
    return res(200,{jsonrpc:'2.0',id:m.id,result:{content:[{type:'text',text:JSON.stringify(d)},note]}})};
  const P={getProperty:k=>props[k]||null,setProperty:(k,v)=>{props[k]=v},deleteProperty:k=>{delete props[k]}};
  const {ex,ctx}=loadNew({PropertiesService:{getScriptProperties:()=>P},UrlFetchApp:{fetch:(u,o)=>answer(Object.assign({url:u},o)),fetchAll:l=>l.map(answer)}});
  const today=ctx.fmtDate_(new Date(),'yyyy-MM-dd');
  ctx.cfgTokenOk_=()=>({nombre:'Omri'});ctx.ss_=()=>({});
  ctx.readTab_=(ss,n)=>{if(n==='Salidas')return [['-66234931','258806','Bacalar Lagoon Boat Tour','',today,'09:30']];if(n==='Campos')return [['2036403']];return [11,12].map(pk=>{const r=Array(52).fill('');r[0]=pk;r[2]='booked';r[6]='-66234931';return r})};
  ctx.sheet_=()=>({getLastRow:()=>1,getRange:()=>({setNumberFormat(){return this},setValues(v){v.forEach(x=>rows.push(x))}})});
  return {out:J(ex.fhmProbar('1','t',key)),props,rows,sent};
}
test('round126: whole test: key kept only when accepted, never in the results or the sheet',()=>{
  const a=run(200,'Bearer '+KEY); assert.deepStrictEqual(a.out.pasos.map(x=>[x.t,x.ok]),['Conexión','Resumen de hoy','Elegir una salida','Tripulación','Reservas de esa salida','Check-in','Barcos','Campos (bitácora y reservas)'].map(t=>[t,true]));
  assert.strictEqual(a.props.FH_MCP_KEY,KEY); assert.ok(a.out.pasos[7].d.indexOf('1 de 1')===0&&a.out.pasos[6].d==='El Cormoran 4');
  assert.ok(a.sent.every(r=>r.url==='https://mcp.fareharbor.com/mcp'&&r.headers.Authorization==='Bearer '+KEY)&&a.sent[2].headers['Mcp-Session-Id']==='S1');
  assert.ok(!JSON.stringify([a.out,a.rows]).includes(KEY)&&a.rows.length===8);
  const b=run(401,KEY); assert.deepStrictEqual([b.out.pasos.length,b.out.pasos[0].ok,b.out.key,b.props.FH_MCP_KEY],[1,false,false,undefined]); assert.ok(!JSON.stringify([b.out,b.rows]).includes(KEY));
});

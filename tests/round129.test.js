// Round 129: the real Ingreso neto comes from FareHarbor (no Comercial report), always without IVA
const assert=require('assert');const {loadNew,J,test,fakeSpreadsheet,fakeEnv}=require('./lib');
const {ex}=loadNew();
const bk=(pk,net,gross,fee)=>({pk,net_charter_revenue:net,receipt:{gross,processing_fee:fee}});
// real figures read on 22 Dec 2026
test('round129: fhmNeto_ on real bookings: net + fee; unpaid direct = nothing yet; unpaid affiliate = its invoice',()=>{
  assert.deepStrictEqual(J(ex.fhmNeto_(bk(394186284,75856,'790.00','31.44'))),{pk:'394186284',net:758.56,fee:31.44});
  assert.strictEqual(ex.fhmNeto_(bk(397384432,0,'0.00','0.00')).net,null);
  assert.strictEqual(ex.fhmNeto_(bk(397059852,525000,'0.00','0.00')).net,5250);
  assert.strictEqual(ex.fhmNeto_(bk(1,0,'100.00','0.00')).net,0); // paid, all of it for the affiliate
  assert.strictEqual(ex.fhmNeto_({pk:2}).net,null);
});
test('round129: IVA out of neto, with the share of tax of the booking',()=>{
  const b=(tot,tax)=>({pk:1,receipt_total:tot*100,receipt_taxes:tax*100});
  assert.strictEqual(ex.sinIva_(b(15660,2160),15660),13500);   // #397916451 Aviomar
  assert.strictEqual(ex.sinIva_(b(1206.4,166.4),1206.4),1040); // #381454000 Journaway
  assert.strictEqual(ex.sinIva_(b(9236,1273.93),14105.6),12160); // #395936623 Malinali: collected less than its invoice
  assert.strictEqual(ex.sinIva_(b(884,0),663),663);assert.strictEqual(ex.sinIva_({pk:1},663),663);
});
test('round129: a price or payment change after the reading brings the estimate back; Comercial rows have no key and stay',()=>{
  const b={pk:9,status:'booked',receipt_total:88400,amount_paid:88400,invoice_price:66300,affiliate_company:{name:'Che'}},k=ex.montosKey_(b);
  assert.deepStrictEqual(J(ex.incomeCells_(b,'booked','',{9:628.18,'fee:9':34.82,'k:9':k},null)),[663,'']);
  assert.deepStrictEqual(J(ex.incomeCells_(Object.assign({},b,{invoice_price:70000}),'booked','',{9:628.18,'fee:9':34.82,'k:9':k},null)),[700,'estimado']);
  assert.deepStrictEqual(J(ex.incomeCells_(b,'booked','',{9:640},null)),[640,'']);
});
const H=ex.RES_HEADERS,row=(pk,d,o)=>Object.assign(Array(H.length).fill(''),{0:pk,2:'booked',3:'sí',6:'av'+d,7:'1',9:d,22:100,23:100,24:80,30:80,31:'estimado',39:0},o||{});
test('round129: which days are read: changed totals, older days with estimates once, never bitácora / Santiago / days not over',()=>{
  const R=[row(1,'2026-12-20'),row(2,'2026-12-21'),row(3,'2026-12-21',{13:'Salida'}),row(4,'2026-11-05'),row(5,'2026-11-06',{31:''}),row(6,'2026-12-22'),row(7,'2026-12-20',{2:'cancelled',3:'no',45:50})];
  const f={'2026-12-20':'a','2026-12-21':'b'},go=(prev,max)=>J(ex.fhmDiasNeto_(R,f,prev,'2026-11-22','2026-12-21',max||60));
  assert.deepStrictEqual(go({}),[{fecha:'2026-12-21',pks:['2']},{fecha:'2026-12-20',pks:['1','7']},{fecha:'2026-11-05',pks:['4']}]);
  assert.deepStrictEqual(go({viejos:true,dias:{'2026-12-20':'a','2026-12-21':'x'}}).map(d=>d.fecha),['2026-12-21']);
  assert.deepStrictEqual(go({},2).map(d=>d.fecha),['2026-12-21']); // whole days only
});
test('round129: full pass writes Ingresos + Reservas, is quiet the second time, and re-reads a day whose totals change',()=>{
  const ss=fakeSpreadsheet(),fe=fakeEnv(ss),props={FH_MCP_KEY:'k'.repeat(12)};let total='158.00',net1=6000,falla=false,leidas=0;
  const P={getProperty:k=>k in props?props[k]:null,setProperty:(k,v)=>{props[k]=String(v)},deleteProperty:k=>{delete props[k]},getProperties:()=>Object.assign({},props),setProperties:o=>Object.assign(props,o)};
  fe.PropertiesService={getScriptProperties:()=>P};
  const res=o=>({getResponseCode:()=>200,getContentText:()=>JSON.stringify(o),getHeaders:()=>({})});
  const A=q=>{const m=JSON.parse(q.payload);if(m.method==='initialize')return res({id:1,result:{}});if(!m.id)return res({});const n=m.params.name,a=m.params.arguments;let d;
    if(n==='query_daily_booking')d={rows:[{availability_start_date:'2026-12-21',booking_count:2,net_transaction_after_affiliate_invoices:total,processing_fee_amount:'-4',total_tax:'0'}]};
    else{leidas++;if(falla)return {getResponseCode:()=>429,getContentText:()=>'',getHeaders:()=>({})};d={booking:a.booking_id==='1'?bk(1,net1,'100.00','4.00'):bk(2,0,'0.00','0.00')}}
    return res({id:m.id,result:{content:[{text:JSON.stringify(d)}]}})};
  fe.UrlFetchApp={fetch:(u,o)=>A(o),fetchAll:l=>l.map(A)};
  const G=loadNew(fe),recs=[];G.ctx.recomputeSalidas_=(s,avs)=>recs.push(J(avs));G.ctx.rebuildControl=()=>{};G.ctx.Utilities.sleep=()=>{};
  const sh=G.get('sheet_')(ss,'Reservas',H);sh.getRange(2,1,2,H.length).setValues([row(1,'2026-12-21',{22:116,23:116,39:16}),row(2,'2026-12-21',{23:0})]);
  const now=Date.parse('2026-12-22T12:05:00Z'),go=()=>J(G.get('fhmNetoPasada_')(ss,now)),R=()=>ss.getSheetByName('Reservas')._d.rows,I=()=>ss.getSheetByName('Ingresos')._d.rows;
  assert.deepStrictEqual(go(),{ok:true,dias:1,reservas:2,cambios:1});
  assert.deepStrictEqual([R()[1][30],R()[1][31],R()[1][44],R()[2][30],R()[2][31]],[55.17,'',4,80,'estimado']); // (60 + 4) without 16/116 of IVA; the unpaid one keeps the estimate
  assert.deepStrictEqual(recs,[['av2026-12-21']]);assert.strictEqual(I()[1][3],'FareHarbor');
  assert.strictEqual(go().reservas,0);assert.strictEqual(leidas,2);
  total='170.00';net1=7000;assert.strictEqual(go().cambios,1);assert.strictEqual(R()[1][30],63.79);
  total='171.00';falla=true;assert.throws(go,/429/);falla=false;assert.strictEqual(go().reservas,2); // a failed day is read again
  props.REBUILD_PENDING='1';assert.deepStrictEqual(go(),{omitido:true});
});

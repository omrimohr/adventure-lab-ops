// Round 125: gasoline of cancelled / moved tours that went out has its boat; unnamed litres are shared evenly
const assert=require('assert'),fs=require('fs'),path=require('path');const {loadNew,J,test}=require('./lib');
const {ex}=loadNew(),H=3600000;
const R=(pk,st,av,ops,rec)=>{const r=Array(52).fill('');r[0]=pk;r[2]=st;r[6]=av;r[13]=ops;r[50]=rec;return r};
const dep=(o)=>Object.assign({pk:'x',fecha:'2026-12-08',h:3,barco:'ponton',activas:1,ext:false,own:0,sal:true,bit:0,bitG:{},bitB:{},gb:['ponton'],gl:[],glb:[]},o);
test('round125: boat of a cancelled / moved booking (real: 4 Dec #394579648 El Cormoran, 10 Dec #395658471 El Rey)',()=>{
  const m=J(ex.barcosDeCanceladas_([R(394579648,'rebooked','2014472568','','309960:El Cormoran:4'),R(395658471,'cancelled','2014472570','','309957:El Rey:4'),R(1,'booked','9','','309957:El Rey:4'),R(2,'cancelled','8','Salida','309957:El Rey:4'),R(3,'cancelled','7','','97667:Tablas de SUP:5')]));
  assert.deepStrictEqual(m,{2014472568:['El Cormorán'],2014472570:['El Rey']});
});
test('round125: gasoline written in the bitácora is an expense even when nobody is booked any more',()=>{
  assert.ok(ex.gasPropia_(dep({activas:0,sal:false,bit:20}))); assert.ok(!ex.gasPropia_(dep({activas:0,sal:false,bit:0})));
});
test('round125: litres without a boat are shared evenly between the boats of the tour; every litre counts once',()=>{
  const two=J(ex.gasPorBarco_([dep({gl:['La Flaca','El Cormorán'],bitB:{'':20}})],'2026-12-01','2026-12-21'));
  assert.deepStrictEqual([two['La Flaca'].l,two['La Flaca'].h,two['El Cormorán'].l],[10,3,10]);
  const mix=J(ex.gasPorBarco_([dep({ext:true,own:1,gl:['La Flaca','El Rey','El Cormorán'],bitB:{'':30}})],'2026-12-01','2026-12-21')); // one captain of ours next to external boats: 1 boat's hours, shared
  assert.deepStrictEqual(Object.keys(mix).map(b=>[mix[b].l,mix[b].h]),[[10,1],[10,1],[10,1]]);
  const named=J(ex.gasPorBarco_([dep({ext:true,own:1,gl:['La Flaca','El Rey'],glb:['La Flaca'],bitB:{'La Flaca':5,'':10}})],'2026-12-01','2026-12-21'));
  assert.deepStrictEqual([named['La Flaca'].l,named['El Rey']],[15,undefined]);
});
test('round125: wiring',()=>{const c=fs.readFileSync(path.join(__dirname,'../apps-script/Code.gs'),'utf8');
  assert.ok(/canBy = barcosDeCanceladas_\(resAll\)/.test(c)&&/Number\(s\[8\]\) > 0 \? \[\] : canBy\[pk\]/.test(c)&&/setProperty\('MIG_R125_EST', '1'\)/.test(c));});

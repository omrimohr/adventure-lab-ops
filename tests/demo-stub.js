// Browser-side stub for the demo build: answers every API fn of the Apps Script from in-memory demo data (no network).
// Dates are relative to the real current date at view time. Writes update the in-memory data.
(function(){
'use strict';
try{localStorage.setItem('adv_ops_pin',window.__PIN||'0000')}catch(e){}   // auto-login as admin "Omri" (no PIN screen)
const p2=n=>String(n).padStart(2,'0');
const ymd=d=>d.getFullYear()+'-'+p2(d.getMonth()+1)+'-'+p2(d.getDate());
const addDays=(n)=>{const d=new Date();d.setHours(12,0,0,0);d.setDate(d.getDate()+n);return ymd(d)};
// Demo clock: starts at 12:20 on the real date and advances in real time, so the "Terminadas / En curso / Próximas" sections always show all three states.
const CLK0=Date.now(),hm=()=>{const t=12*60+20+Math.floor((Date.now()-CLK0)/60000);return p2(Math.floor(t/60)%24)+':'+p2(t%60)};
const wkStartOf=(s)=>{const d=new Date(s+'T12:00:00');d.setDate(d.getDate()-((d.getDay()-4+7)%7));return ymd(d)};
const mins=t=>Number(t.slice(0,2))*60+Number(t.slice(3,5));
const tstr=m=>p2(Math.floor(m/60))+':'+p2(m%60);

// ---------- catalog ----------
const ITEMS=[
 {id:'cer',name:'Cerveza',icon:'🍺',unitIcon:'🥫',controlStock:true,group:'Bebidas',unit:'lata',units:'latas',pack:24,packName:'caja',price:17.5,min:120,field:'Cerveza',active:true},
 {id:'agu',name:'Agua',icon:'💧',unitIcon:'',controlStock:true,group:'Bebidas',unit:'botella',units:'botellas',pack:12,packName:'paquete',price:9,min:48,field:'Agua',active:true},
 {id:'ref',name:'Refresco',icon:'🥤',unitIcon:'🥫',controlStock:true,group:'Bebidas',unit:'lata',units:'latas',pack:24,packName:'caja',price:14,min:48,field:'Coca-Cola',active:true},
 {id:'vin',name:'Vino',icon:'🍷',unitIcon:'🍶',controlStock:true,group:'Bebidas',unit:'botella',units:'botellas',pack:6,packName:'caja',price:185,min:24,field:'Vino',active:true},
 {id:'gas',name:'Gasolina',icon:'⛽',unitIcon:'',controlStock:true,group:'Combustible',unit:'litro',units:'litros',pack:1,packName:'litro',price:24.8,min:80,field:'Gasolina',active:true},
 {id:'hie',name:'Hielo',icon:'🧊',unitIcon:'',controlStock:false,group:'Consumo directo',unit:'bolsa',units:'bolsas',pack:1,packName:'bolsa',price:45,min:0,field:'Hielo',active:true},
 {id:'fru',name:'Fruta',icon:'🍉',unitIcon:'',controlStock:false,group:'Consumo directo',unit:'persona',units:'personas',pack:1,packName:'persona',price:18,min:0,field:'Fruta',active:true},
 {id:'cde',name:'Desayuno Staff',icon:'🍳',unitIcon:'',controlStock:false,group:'Comida empleado',unit:'comida',units:'comidas',pack:1,packName:'comida',price:40,min:0,field:'',active:true},
 {id:'cda',name:'Almuerzo Staff',icon:'🍽️',unitIcon:'',controlStock:false,group:'Comida empleado',unit:'comida',units:'comidas',pack:1,packName:'comida',price:50,min:0,field:'',active:true}];
const gr0=bk=>bk.reduce((a,x)=>a+x.net,0);
const TOURS=[
 {pk:'258806',name:'Bacalar Lagoon Boat Tour',tipo:'compartido',barco:'ponton'},
 {pk:'274513',name:'Shared Sailing Tour',tipo:'compartido',barco:'catamaran'},
 {pk:'244132',name:'Private Boat Tour',tipo:'privado',barco:'ponton'},
 {pk:'244134',name:'Sunrise Paddleboard Tour',tipo:'compartido',barco:'sup'},
 {pk:'258044',name:'Kayak Rental - The Yak Lakehouse',tipo:'renta',barco:'kayak'}];
const BARCO={ponton:'Pontón',catamaran:'Catamarán',sup:'Tablas SUP',kayak:'Kayaks'};
const CREW_NAMES={cap:['Juan Pérez','Mauricio Canul','Rafael Tun'],mar:['Luis Martínez','Pedro Chan','Diego May'],guia:['Ignacio Arceo','Ana Rosado'],inst:['Carlos Pech']};
const ROLE_LABEL={cap:'Capitán',mar:'Marinero',guia:'Guía',inst:'Instructor líder'};
const PAY={cap:{ponton:450,catamaran:550},mar:{ponton:300,catamaran:350},guia:{ponton:250,sup:250,catamaran:250},inst:{sup:400}};
const NAMES=['Emma Johnson','Carlos Ramírez','Sophie Martin','Lucía Fernández','Daniel Kim','Hannah Müller','Mateo Rossi','Valeria Gómez','Tom Becker','Camila Torres','Andrés Soto','Julie Dubois','Ricardo Herrera','Olivia Brown','Marco Bianchi','Fernanda Ruiz'];

// ---------- departures ----------
const SCHED=[ // [dayOffset, time, itemIdx, resources, crew roles]
 [-1,'09:00',0,['Barracuda'],'cap,mar,guia'],[-1,'10:30',1,['Cormorán'],'cap,mar'],[-1,'14:00',2,['Ramona'],'cap,mar'],[-1,'16:00',0,['Barracuda'],'cap,mar,guia'],
 [0,'07:00',3,['SUP Yak'],'inst,guia'],[0,'08:30',4,['Kayaks Yak'],'guia'],[0,'09:00',0,['Barracuda'],'cap,mar,guia'],[0,'10:00',1,['Cormorán','La Flaca'],'cap,mar'],
 [0,'10:30',2,['Ramona'],'cap,mar'],[0,'11:30',0,['Barracuda','Ramona'],'cap,mar,mar,guia,inst'],[0,'13:00',1,[],'cap,mar'],[0,'14:00',2,['Ramona'],'cap,mar'],
 [0,'15:30',0,['Barracuda'],'cap,mar,guia'],[0,'15:00',4,['Kayaks Yak'],''],[0,'17:00',1,['Cormorán'],'cap,mar'],
 [1,'09:00',0,['Barracuda'],'cap,mar,guia'],[1,'10:00',1,['Cormorán'],'cap,mar'],[1,'11:00',2,['Ramona'],'cap,mar'],[1,'07:00',3,['SUP Yak'],'inst,guia']];
const RPK={Barracuda:309946,Ramona:309950,'Cormorán':309951,'La Flaca':309952,'SUP Yak':309960,'Kayaks Yak':309961};
const LONGNAME='Private Healing Boat Tour (La Ramona) · Atardecer con cena';
const FHB='https://fareharbor.com/thegaiaexperience/dashboard/?overlay=/contacts/';
const PRICE={0:650,1:1200,2:4200,3:850,4:450};
let seed=7;const rnd=()=>{seed=(seed*16807)%2147483647;return seed/2147483647};
const pick=(a)=>a[Math.floor(rnd()*a.length)];
let bkId=393004100; // realistic 9-digit FareHarbor-style numbers (demo only)
function makeDeps(){
  const T=addDays(0),now=mins(hm());
  return SCHED.map((s,i)=>{
    const [off,time,ti,res,crewS]=s,tour=TOURS[ti],date=addDays(off),end=tstr(mins(time)+(ti===4?240:ti===3?120:180)),endKey=date+' '+end;
    const nb=ti===2?1:ti===4?2:1+Math.floor(rnd()*3);
    const bookings=[];
    for(let k=0;k<nb;k++){
      const pax=ti===2?4+Math.floor(rnd()*4):ti===4?2+Math.floor(rnd()*3):2+Math.floor(rnd()*4);
      const gross=ti===2?PRICE[2]:pax*PRICE[ti];
      const exact=off<0||(off===0&&k===0&&i%3===0);
      const affiliate=rnd()<.25;
      const net=Math.round(gross*(affiliate?.78:.93));
      const kids=pax>3&&ti!==2&&rnd()<.5;
      bookings.push({id:'#'+(++bkId),url:(i===6&&k===0)?'':FHB+(364756000+bkId)+'/bookings/'+(10000+bkId)+'-demo/',name:pick(NAMES),pax:pax,types:ti===2?'1× Private Group':kids?(pax-1)+'× Adult, 1× Child':pax+'× Adult',gross:gross,net:net,est:!exact,alert:''});
    }
    const crew=crewS.split(',').filter(Boolean).map((r,j)=>{
      const nm=CREW_NAMES[r][(i+j)%CREW_NAMES[r].length];const base=(PAY[r]||{})[tour.barco]||250;
      return {n:nm,r:ROLE_LABEL[r],pay:{base:base,hx:0,tot:base},alert:''};
    });
    // round 5: crew notes (boat) + external captain with amount + Costos adicionales (parsed / unparsed)
    if(res.length>1)crew.forEach((c,j)=>{c.nt='Barco: '+res[j%res.length];c.bc=res[j%res.length]});
    let ca={items:[],total:0,unparsed:false,rest:[],raw:''};
    // round 71: external boat rental. i=0 amount in the note; i=6 no amount ("falta costo"); i=2 an app value that wins over the note
    if(i===0){crew.push({n:'Capitan Externo',r:'Capitán',nt:'San Ángel (Alianza) $2,700',bc:'San Ángel',emp:'Alianza',who:'',src:'nota',ext:true,note:'San Ángel (Alianza) $2,700',monto:2700,pay:{base:0,hx:0,tot:0},alert:''});
      ca={items:[{label:'gasolina extra',amount:300,ext:false}],total:300,unparsed:false,rest:[],raw:'gasolina extra $300'}}
    if(i===3)ca={items:[{label:'hielo extra',amount:90,ext:false}],total:90,unparsed:true,rest:['lo paga la oficina'],raw:'hielo extra $90 · lo paga la oficina'};
    if(i===6)crew.push({n:'Capitan Externo',r:'Capitán',nt:'San Ángel (Alianza)',bc:'San Ángel',emp:'Alianza',who:'',src:'',ext:true,note:'San Ángel (Alianza)',monto:null,pay:{base:0,hx:0,tot:0},alert:'Falta costo en la nota del Capitán Externo'});
    if(i===2)crew.push({n:'Capitan Externo',r:'Capitán',nt:'La Reina (Alianza) $2,700',bc:'La Reina',emp:'Bacalar Boats',who:'',src:'app',rid:'REdemo1',ext:true,note:'La Reina (Alianza) $2,700',monto:3100,pay:{base:0,hx:0,tot:0},alert:''});
    if(off===0&&time==='13:00')crew.push({n:'Beto (externo)',r:'',ext:true,note:'Pagar a Carmelita',pay:{base:0,hx:0,tot:0},alert:''});
    if(off===0&&time==='14:00')crew.push({n:'Ana Rosado',r:'',pay:{base:0,hx:0,tot:0},alert:''});
    const carries=ti!==4;                   // bitácora applies to every item except rentals (round 4 rule)
    const started=(date<T)||(date===T&&mins(time)<=now),ended=(date<T)||(date===T&&mins(end)<now);
    let bit='No aplica';
    if(carries){
      if(ended)bit=(i%4===1)?'Sin bitácora':(i%4===2)?'Falta regreso':'Completa';
      else if(started)bit='Falta regreso';
      else bit='Sin bitácora';
    }
    const idaDone=/^(Completa|Falta regreso)$/.test(bit),regDone=/^(Completa|Falta salida)$/.test(bit);
    const pax=bookings.reduce((a,b)=>a+b.pax,0);
    const out=idaDone?{cer:Math.round(pax*2.5),agu:pax*2,ref:pax,gas:ti===1?55:40,hie:2}:null;
    const back=regDone?{cer:Math.round(pax*0.9),agu:pax,ref:Math.round(pax*0.3)}:null;
    let costs=null;
    if(idaDone&&regDone){const b=out.cer*17.5-back.cer*17.5+(out.agu-back.agu)*9+(out.ref-back.ref)*14,g=out.gas*24.8,h=90,ev=crew.reduce((a,c)=>a+c.pay.tot,0);
      const f=pax*18,tot=b+g+h+f+ev+ca.total;const gr=bookings.reduce((a,x)=>a+x.net,0);costs={b:b,g:g,h:h,f:f,des:0,ev:ev,ca:ca.total,tot:tot,pct:gr?tot/gr*100:null}}
    if(tour.pk==='244134'&&ended){costs=costs||{b:240,g:0,h:90,f:0,ev:400,ca:0,aj:0,ext:[],adic:0,tot:730,pct:null};costs.des=1480;costs.desD='14 cli + 2 ins';costs.tot+=1480;costs.pct=gr0(bookings)?costs.tot/gr0(bookings)*100:null}
    if(costs){const exs=crew.filter(c=>c.ext&&c.src!==undefined);costs.ext=exs.map(c=>({barco:c.bc||'',empresa:c.emp||'',persona:c.who||'',monto:c.monto==null?null:c.monto,src:c.src||'',clave:'capitan externo',id:c.rid||'',cid:'',pend:c.monto==null}));costs.tot+=exs.reduce((a,c)=>a+(c.monto||0),0)}
    const resObjs=res.map(n=>({pk:String(RPK[n]),name:n,n:ti===2?pax:ti>=3?pax:Math.min(pax,10)}));
    // second resource gets the overflow
    if(resObjs.length>1){resObjs[1].n=Math.max(1,Math.floor(pax/3));resObjs[0].n=pax-resObjs[1].n}
    return {id:String(9000+i),itemPk:tour.pk,date:date,time:time,end:endKey,item:(off===0&&time==='14:00')?LONGNAME:tour.name,label:'',boat:BARCO[tour.barco]||'',barco:tour.barco,tipo:tour.tipo,
      hl:tour.pk==='258806'?'Morning Splash · 2 h':tour.pk==='244134'?'Sunrise Paddle · 2 h':'',crew:crew,bookings:bookings,out:out,back:back,extras:idaDone&&i%3===0?'Jugo y botanas':'',ca:ca,hx:0,rev:(off<0&&i%2===0)?{by:'Jesús',at:'16:20',day:date,hm:'16:20'}:null,
      bit:bit,alerts:'',netSource:bookings.some(b=>b.est)?'estimado':'',costs:costs,paxTxt:String(pax),
      salidaPk:'',regresoPk:'',salidaId:idaDone?'#'+(393010200+i):'',regresoId:regDone?'#'+(393010300+i):'',salidaUrl:idaDone?FHB+(364800000+i)+'/bookings/ops-ida-'+i+'/':'',regresoUrl:regDone?FHB+(364900000+i)+'/bookings/ops-reg-'+i+'/':'',
      gross:bookings.reduce((a,b)=>a+b.gross,0),res:resObjs};
  });
}

// round 6: check-in / no-show + booking detail (note, pago, canal, campos, teléfono). Deterministic by index (no rnd → the rest of the demo is unchanged).
function decorate(deps){
  const T=addDays(0),now=mins(hm());
  deps.forEach((d,i)=>{
    const started=d.date<T||(d.date===T&&mins(d.time)<=now);let dn=0,dt=0,dns=0;
    d.bookings.forEach((b,k)=>{
      const det=[];String(b.types).split(', ').forEach(t=>{const m=/^(\d+)× (.*)$/.exec(t);for(let j=0;j<+m[1];j++)det.push({t:m[2],s:'pending'})});
      const mode=!started?'none':(i%4===1&&k===0)?'part':(i%4===2&&k===0)?'noshow':'all';
      det.forEach((x,j)=>{x.s=mode==='all'?'in':mode==='part'?(j===0?'pending':'in'):mode==='noshow'?(j===0?'noshow':'in'):'pending'});
      const c={in:det.filter(x=>x.s==='in').length,n:det.length,ns:det.filter(x=>x.s==='noshow').length,det:det};
      b.ci=c;dn+=c.in;dt+=c.n;dns+=c.ns;
      b.pk=String(393004100+i*10+k);b.paid=(i%5===0&&k===0)?Math.round(b.gross/2):b.gross;
      b.note=(k===0&&i%3===0)?'Cumpleaños de la abuela. Llegan en 2 carros, pedir estacionamiento. Sin gluten en la fruta.':'';
      b.aff=['The Yak Lake House','GetYourGuide - MXN - API','','Che Bacalar','TripAdvisor Experiences/Viator - MXN - API',''][(i+k)%6];b.src=b.aff?'direct':((i+k)%6===2?'online':'direct');b.by=b.aff?'theyak':((i+k)%6===2?'':'Valentin');
      b.res=[{pk:'1',n:b.pax||2,c:'Huracán'}];b.created=addDays(-3-(i%4))+' 1'+(k+1)+':2'+(i%6);
      b.tel=(i%7===3)?'':'+52 983 '+(100+i*13)+' '+(2000+i*37+k);
      b.campos=(k===0&&i%2===0)?'Hotel: Magic Bacalar | Alergias: nueces | Talla chaleco: M ×2':'';
      // round 16: money detail (as FareHarbor shows it). Defaults: IVA 16% included; i%7===1 (k===0) gets a discount + card fee, i%7===4 a surcharge + partial payment.
      b.tot=b.gross;b.inv=b.gross;b.sub=Math.round(b.gross/1.16*100)/100;b.iva=Math.round((b.gross-b.sub)*100)/100;b.disc=[];b.extra=[];b.refund=0;b.fee=null;
      b.pays=[{t:b.aff?'affiliate':'card',v:b.paid}];b.saldo=Math.round((b.tot-b.paid)*100)/100;
      if(i%7===1&&k===0){b.disc=[{n:'Promo Last minute',code:'TheYak10',v:-85}];b.fee=Math.round(b.paid*.04*100)/100;b.refund=100;b.pays.push({t:'cash',v:150})}
      if(i%7===4&&k===0){b.extra=[{n:'Card processing fee (4%)',code:'',v:Math.round(b.gross*.04*100)/100}];b.fee=Math.round(b.gross*.04*100)/100}
    });
    d.ci=dt?{in:dn,n:dt,ns:dns}:null;if(dns)d.alerts='No show: '+dns;
  });
  return deps;
}
// ---------- state ----------
const D={};
function init(){
  const T=addDays(0);
  D.deps=decorate(makeDeps());
  // round 7: one departure per day whose bookings are ALL cancelled (no active bookings) and with a warning: it must not count in the day summary
  [-1,0].forEach((off,n)=>{const b=D.deps[0];D.deps.push(Object.assign({},b,{id:String(9090+n),date:addDays(off),time:'18:'+(n?'30':'00'),end:addDays(off)+' 21:00',bookings:[],gross:0,res:[],crew:[{n:'Pedro Chan',r:'',pay:{base:0,hx:0,tot:0},alert:''}],out:null,back:null,costs:null,ca:{items:[],total:0,unparsed:false,rest:[],raw:''},extras:'',rev:null,bit:'Sin bitácora',ci:null,alerts:'',netSource:'',salidaId:'',regresoId:'',salidaUrl:'',regresoUrl:''}))});
  D.items=ITEMS.map(x=>Object.assign({},x));
  const buys=[
   {id:'c1',d:addDays(-6),sup:'Depósito Bacalar',lines:[{i:'cer',q:240,p:17.5},{i:'ref',q:120,p:14}],ticket:'',note:'',annulled:false,hasta:'',history:[{d:addDays(-6),a:'Registrada · Omri',r:''}]},
   {id:'c2',d:addDays(-3),sup:'Gasolinera Chetumal',lines:[{i:'gas',q:200,p:24.8}],ticket:'',note:'',annulled:false,hasta:'',history:[{d:addDays(-3),a:'Registrada · Jesús',r:''}]},
   {id:'c3',d:addDays(-2),sup:'Súper del Lago',lines:[{i:'agu',q:144,p:9},{i:'vin',q:12,p:185}],ticket:'',note:'Para el fin de semana',annulled:false,hasta:'',history:[{d:addDays(-2),a:'Registrada · Jesús',r:''}]}];
  D.purchases=buys;
  D.moves=[];
  buys.forEach(c=>c.lines.forEach(l=>D.moves.push({d:c.d,i:l.i,q:l.q,c:l.p,t:'Compra',ref:c.sup,cid:c.id,noStock:!D.items.find(x=>x.id===l.i).controlStock})));
  D.moves.push({d:addDays(-1),i:'cer',q:-70,c:17.5,t:'Bitácora',ref:'09:00 Bacalar Lagoon Boat Tour',dep:'9000'});
  D.moves.push({d:addDays(-1),i:'agu',q:-30,c:9,t:'Bitácora',ref:'09:00 Bacalar Lagoon Boat Tour',dep:'9000'});
  D.moves.push({d:addDays(-1),i:'gas',q:-45,c:24.8,t:'Bitácora',ref:'10:30 Shared Sailing Tour',dep:'9001'});
  D.moves.push({d:addDays(-1),i:'cer',q:-6,c:17.5,t:'Ajuste · Merma',ref:'Se rompieron al descargar',aj:true,mot:'Merma',nota:'Se rompieron al descargar',por:'Jesús',k:'seed-aj-1'});
  // round 85: ajustes que piden «no cuenta como costo» (uno pendiente para Omri, uno ya autorizado)
  D.moves.push({d:addDays(-2),i:'cer',q:-60,c:17.5,t:'Ajuste · Merma',ref:'Cerveza vencida, se devolvió al proveedor',aj:true,mot:'Merma',nota:'Cerveza vencida, se devolvió al proveedor',por:'Jesús',k:'seed-aj-2',rw:12,rg:1,nc:'solicitado'});
  D.moves.push({d:addDays(-3),i:'ref',q:-10,c:14,t:'Ajuste · Merma',ref:'Latas golpeadas',aj:true,mot:'Merma',nota:'Latas golpeadas',por:'Jesús',k:'seed-aj-3',rw:13,rg:2,nc:'autorizado'});
  D.moves.sort((a,b)=>a.d<b.d?-1:a.d>b.d?1:0);
  D.priceLog={cer:[{d:addDays(-30),p:16.5,cid:'x'},{d:addDays(-6),p:17.5,cid:'c1'}],gas:[{d:addDays(-3),p:24.8,cid:'c2'}]};
  D.rates=[
   {id:2,l:'Capitán · pontón',amt:450,u:'salida',note:'',pending:false},{id:3,l:'Capitán · catamarán',amt:550,u:'salida',note:'',pending:false},
   {id:4,l:'Marinero · pontón',amt:300,u:'salida',note:'',pending:false},{id:5,l:'Guía',amt:250,u:'salida',note:'',pending:false},
   {id:6,l:'Instructor líder',amt:400,u:'salida',note:'',pending:false},{id:7,l:'Hora extra (capitán y marinero)',amt:100,u:'hora',note:'',pending:false},
   {id:8,l:'Día festivo',amt:'',u:'salida',note:'Por definir',pending:true}];
  D.paid={};D.weekly=[];
  D.externos=[{d:T,time:'13:00',item:'Shared Sailing Tour',pk:'9010',r:'Marinero',n:'Beto (externo)',note:'Pagar a Carmelita',alert:'',monto:null,bc:'',emp:'',who:'',src:''},
    {d:addDays(-1),time:'09:00',item:'Bacalar Lagoon Boat Tour',pk:'9000',r:'Capitan',n:'Capitan Externo',note:'San Ángel (Alianza) $2,700',alert:'',monto:2700,bc:'San Ángel',emp:'Alianza',who:'',src:'nota'},
    {d:addDays(-1),time:'14:00',item:'Bacalar Lagoon Boat Tour',pk:'9002',r:'Capitan',n:'Capitan Externo',note:'La Reina (Alianza) $2,700',alert:'',monto:3100,bc:'La Reina',emp:'Bacalar Boats',who:'',src:'app'},
    {d:T,time:'09:00',item:'Bacalar Lagoon Boat Tour',pk:'9006',r:'Capitan',n:'Capitan Externo',note:'San Ángel (Alianza)',alert:'Falta costo en la nota del Capitán Externo',monto:null,bc:'San Ángel',emp:'Alianza',who:'',src:''},
    {d:T,time:'11:00',item:'Private Boat Tour',pk:'9007',r:'Renta',n:'',note:'',alert:'',monto:800,bc:'Lancha 2',emp:'',who:'',src:'app'}];
  D.rentasSug={empresas:['Alianza','Bacalar Boats'],barcos:['La Reina','Lancha 2','San Ángel']};
  D.control=[];
  for(let k=0;k<12;k++){const d=addDays(-k),n=D.deps.filter(x=>x.date===d).length||(k%7===0?0:4);
    D.control.push({d:d,dia:'',sal:n,res:n*3,ex:k>1?n*2100:0,est:k<=1?n*2300:0,estado:k===0?'⏳ Hoy':k===1?'⚠️ Falta reporte de Comercial':'✅ Exacto'})}
  D.tours=TOURS.concat([{pk:'337347',name:'Pontón Privado [HBTS]',tipo:'privado',barco:'ponton'},{pk:'696746',name:'Private Healing Boat Tour (La Ramona)',tipo:'privado',barco:'catamaran'}]);
  D.comidas=[{d:addDays(-1),n:'Luis Martínez',tipo:'desayuno',q:1,nota:'',por:'Jesús'},{d:addDays(-1),n:'Juan Pérez',tipo:'almuerzo',q:1,nota:'',por:'Jesús'}];
  const nowS=T+' '+hm();
  D.fh={ultimo:nowS,hoy:23,dups:3,errores:0,eventos:[
    {at:nowS,t:'Reserva',s:'Bacalar Lagoon Boat Tour · '+T+' 09:00'},{at:T+' 08:12',t:'Reserva cancelada',s:'Private Boat Tour · '+T+' 14:00'},
    {at:T+' 07:48',t:'Reserva',s:'Shared Sailing Tour · '+addDays(1)+' 10:00'}]};
  const ms=Date.now();
  D.pend=[
   {kind:'tipo',clave:'4242',name:'Student',pk:'4242',en:'258806 · Bacalar Lagoon Boat Tour',ejemplo:'',actual:{uso:'pax'},opciones:['pax','no cuenta','ops salida','ops regreso'],visto:addDays(-3)+' 11:20',ms:ms-3*86400000},
   {kind:'campo',clave:'8888',name:'Pet name',pk:'8888',en:'244132 · Private Boat Tour',ejemplo:'Rex',actual:{uso:'ignorar',prod:''},opciones:[],visto:addDays(-1)+' 09:05',ms:ms-86400000},
   {kind:'item',clave:'999001',name:'Sunset Cruise',pk:'999001',en:'',ejemplo:'',actual:{tipo:'compartido',barco:'',bitacora:'no',fields:[]},opciones:{tipos:[],barcos:[],campos:[]},visto:T+' 07:10',ms:ms-3600000}];
  D.salud=[{nivel:'warn',tipo:'bitacora',texto:'Falta bitácora: '+addDays(-1)+' 14:00 Private Boat Tour',rol:'todos',fecha:addDays(-1),av:(D.deps.find(x=>x.date===addDays(-1)&&x.time==='14:00')||D.deps[0]||{}).id},
           {nivel:'warn',tipo:'config',texto:'1 cosa por configurar desde hace más de 2 días',rol:'admin'}];
  // round 24: cancelled departures (all customer bookings cancelled). A) kept money + crew + Salida bitácora ("salió", crew paid in full);
  // B) crew and NO bitácora, cancelled 40 min before → pending decision "¿se paga?"; C) cancelled with nothing at all → hidden by default.
  {
    const y=addDays(-1),mk=(id,time,end,crewL,cn,extra)=>Object.assign({},D.deps[0],{id:id,date:y,time:time,end:y+' '+end,item:'Bacalar Lagoon Boat Tour',label:'',bookings:[],gross:0,res:[],crew:crewL,out:null,back:null,
      costs:null,ca:{items:[],total:0,unparsed:false,rest:[],raw:''},extras:'',rev:null,bit:'Sin bitácora',ci:null,alerts:'',netSource:cn.est&&cn.kept?'estimado':'',salidaId:'',regresoId:'',salidaUrl:'',regresoUrl:'',aj:[],cn:cn},extra||{});
    const cb=(id,name,paid,refund,net,est)=>({id:'#'+id,pk:String(id),name:name,url:FHB+(364800000+id)+'/bookings/'+id+'-demo/',paid:paid,refund:refund,kept:Math.max(0,paid-refund),net:net,est:!!est});
    const staff=(n,r,rate,tot)=>({n:n,r:r,pay:{base:tot,rate:rate,hx:0,tot:tot},alert:''});
    D.deps.push(mk('9101','09:00','12:00',[staff('Juan Pérez','Capitán',450,450),staff('Luis Martínez','Marinero',300,300)],
      {all:true,n:2,bks:[cb(393700101,'Familia Ortega',1800,0,1650,true),cb(393700102,'Sofía Lin',0,0,null,false)],kept:1800,net:1650,est:true,at:addDays(-2)+'T15:30:00.000Z',min:1560,salio:true,need:false},
      {bit:'Falta regreso',out:{cer:12,agu:24},costs:{b:280,g:0,h:0,f:0,des:0,ev:750,tot:1030,pct:62,ca:0,aj:0,ext:[],adic:0},netSource:'estimado'}));
    D.deps.push(mk('9102','14:00','17:00',[staff('Juan Pérez','Capitán',450,0),staff('Luis Martínez','Marinero',300,0)],
      {all:true,n:1,bks:[cb(393700103,'Daniel Weiss',0,0,null,false)],kept:0,net:0,est:false,at:y+'T18:20:00.000Z',min:40,salio:false,need:true},{costs:{b:0,g:0,h:0,f:0,des:0,ev:0,tot:0,pct:null,ca:0,aj:0,ext:[],adic:0}}));
    D.deps.push(mk('9103','17:00','19:30',[],{all:true,n:1,bks:[cb(393700104,'Ana Pech',0,0,null,false)],kept:0,net:0,est:false,at:addDays(-3)+'T12:00:00.000Z',min:4320,salio:false,need:false}));
    D.salud.push({nivel:'warn',tipo:'cancelada',texto:'Cancelada con tripulación: ¿se paga? '+y+' 14:00 Bacalar Lagoon Boat Tour · cancelada 40 min antes',rol:'todos',fecha:y,av:'9102'});
  }
  // round 25: private departures — one with a people count + check-in ("8 pax · ✓ 7/8"), one whose private booking has no # de personas ("? pax")
  {
    const base=D.deps.find(x=>x.bookings&&x.bookings.length)||D.deps[0],bk0=base.bookings[0];
    const pb=(id,pax,q)=>Object.assign({},bk0,{id:'#'+id,pk:String(id),name:q?'Camila Rojas':'Familia Brandt',pax:pax,paxQ:!!q,types:'1× Private Tour',gross:q?4200:5600,net:q?3900:5200,est:false,alert:q?'Falta # de personas':'',ci:q?null:{in:7,n:8,ns:0,det:[]}});
    const pd=(id,time,end,item,b)=>Object.assign({},base,{id:id,date:T,time:time,end:T+' '+end,item:item,label:'',bookings:[b],gross:b.gross,res:[{pk:'163580',name:'Tiamat',n:1}],ci:b.ci?{in:7,n:8,ns:0}:null,alerts:b.alert,rev:null,aj:[],cn:null});
    D.deps.push(pd('9201','06:30','09:30','Pontón Privado [HBTS]',pb(393700201,8,false)));
    D.deps.push(pd('9202','07:00','10:00','Velero Monocasco Privado [HBTS]',pb(393700202,0,true)));
  }
  D.perms={admin:{compras:true,revisar:true,pagar:true,inventario:true,ajuste:true,editar:true,comida:true,ajustes:true,activos:true,config:true},
           op:{compras:true,revisar:true,pagar:false,inventario:false,ajuste:false,editar:false,comida:true,ajustes:true,activos:true,config:false}};
  // round 94: permisos por puesto (copiados de admin / op; una clave vieja 'obsoleta' para comprobar que no se cuenta)
  ['director','administracion','comercial'].forEach(k=>{D.perms[k]=Object.assign({},D.perms.admin)});['coordinador','asistente'].forEach(k=>{D.perms[k]=Object.assign({},D.perms.op)});
  ['admin','director','administracion','comercial','coordinador','asistente','op'].forEach(k=>{D.perms[k].reviews=k!=='op'&&k!=='asistente'});
  D.perms.director.obsoleta=true;D.perms.coordinador.obsoleta=true;D.perms.asistente.pagar=false;D.perms.asistente.activos=false;
  // round 136: reviews — INVENTED (no real guest or review); dates relative to today
  {
    const T0=addDays(0),C=['Juan Pérez','Luis Martínez','Pedro Chan','Ignacio Arceo'];
    const tour=(av,item,off,h,crew,nb)=>({av:String(av),item:item,f:addDays(off),h:h,crew:crew,nb:nb});
    const t1=tour(9000,'Bacalar Lagoon Boat Tour',-1,'09:00',['Juan Pérez','Luis Martínez'],3),t2=tour(9001,'Shared Sailing Tour',-1,'10:30',['Pedro Chan','Ignacio Arceo'],4),
      t3=tour(9101,'Sunrise Paddleboard Tour',-2,'06:10',['Pedro Chan'],4),t4=tour(9102,'Sunrise Paddleboard Tour',-3,'06:10',['Pedro Chan'],8);
    let n=0;const R=(off,s,au,tx,per,o)=>Object.assign({id:'RV'+String(++n).padStart(6,'0'),s:s,f:addDays(off),st:'5',au:au,ti:'',tx:tx,to:'',per:per,du:[],c:per.length?'auto':'',av:'',como:'',tour:null,pos:[]},o||{},o&&o.tour?{av:o.tour.av,como:'auto'}:{});
    D.reviews=[
      R(0,'IN','Laura P.','Pedro was so kind with our kids. Best afternoon of the whole week!',['Pedro Chan'],{to:'Shared Sailing Tour, 10:30',tour:t2,c:'',de:'link'}),
      R(0,'IN','Tom','Salimos 30 minutos tarde y nadie nos avisó.',['Luis Martínez'],{st:'2',tour:t1,c:'',de:'Jesús'}),
      R(0,'TA','Traveler 204','Excelente tour, Pedro es buenísimo',['Pedro Chan'],{pos:[t3,t4,t2]}),
      R(-1,'TA','Marta L','Such great guides! A relaxing afternoon, we would do it again. Thank you Juan and Luis!',['Juan Pérez','Luis Martínez'],{ti:'Best day of our trip',to:'Bacalar Lagoon Boat Tour',tour:t1}),
      R(-1,'TA','Sam R','Ignacio was our tour guide, very friendly and experienced. Highly recommended.',['Ignacio Arceo'],{pos:[t2,t4]}),
      R(-1,'TA','Dana','Juan and Luiz are the best <3',['Juan Pérez'],{du:[{p:'luiz',sug:'Luis Martínez'}],c:'',tour:t1}),
      R(-2,'VI','Kim B','This was really fun! Pedro and Ignacio were excellent guides, skilled sailors and very knowledgeable on the history. Very kind people.',['Pedro Chan','Ignacio Arceo'],{tour:t2}),
      R(-2,'GY','Lea','',[],{to:'Shared Sailing Tour'}),
      R(-3,'GO','Chris M','A lovely day on the water, Luis was a great captain and we learned a lot.',['Luis Martínez'],{}),
      R(-3,'TA','Robin','Pedrito showed us the whole lagoon and made us laugh all day.',[],{du:[{p:'pedrito',sug:'Pedro Chan'}]}),
      R(-3,'TA','Alex','Juan me dio muy buenos consejos para mejorar mi técnica.',['Juan Pérez'],{tour:t3}),
      R(-4,'GY','Noa','The boat was late and there was no shade.',[],{st:'2',to:'Private Boat Tour'}),
      R(-5,'TA','Traveler 88','Luis made the morning. Beautiful lagoon.',['Luis Martínez'],{tour:t1}),
      R(-6,'GY','Ines','Great crew, Juan explained everything.',['Juan Pérez'],{st:'4',tour:t1}),
      R(-7,'TA','Pat','Amazing colours of the water, Ignacio was lovely.',['Ignacio Arceo'],{tour:t2}),
      R(-8,'GO','Lou','Muy recomendable.',[],{}),
      R(-35,'TA','Old guest','Pedro was great.',['Pedro Chan'],{})
    ];
    D.reviewCrew=C.slice().sort();
  }
  D.feedback=[
   {id:'F1',cid:'d1',fecha:addDays(-1)+' 18:42',usuario:'Jesús',tipo:'Error',texto:'Al abrir la bitácora de la salida de las 14:00 la lista de tripulación aparece vacía hasta que actualizo la pantalla dos veces.',pantalla:'Detalle de salida',fechaApp:addDays(-1),version:'v12',url:'https://drive.google.com/demo-captura',estado:'Nuevo',notas:''},
   {id:'F2',cid:'d2',fecha:addDays(-2)+' 09:15',usuario:'Jesús',tipo:'Sugerencia',texto:'Sería útil poder filtrar las salidas por barco.',pantalla:'Operación',fechaApp:addDays(-2),version:'v12',url:'',estado:'En curso',notas:'Lo vemos en la próxima ronda'}];
  // round 20: conceptos, personal (staff) y ajustes de ejemplo (un festivo, una cancelación, un descuento y un costo "Hielo extra")
  D.conceptos=[{n:'Día festivo',t:'pago',m:150,a:true},{n:'Cancelación 50%',t:'pago',m:null,a:true},{n:'Bono',t:'pago',m:null,a:true},{n:'Descuento',t:'pago',m:null,a:true},{n:'Otro',t:'pago',m:null,a:true},
    {n:'Hielo extra',t:'costo',m:null,a:true},{n:'Gasolina extra',t:'costo',m:null,a:true},{n:'Comida tripulación',t:'costo',m:null,a:true},{n:'Reparación',t:'costo',m:null,a:true},{n:'Otro',t:'costo',m:null,a:true},{n:'Propina vieja',t:'pago',m:null,a:false}];
  D.staff=['Ana Rosado','Carlos Pech','Diego May','Ignacio Arceo','Juan Pérez','Luis Martínez','Mauricio Canul','Pedro Chan','Rafael Tun'];
  const sumAj=l=>Math.round(l.reduce((a,x)=>a+x.monto,0)*100)/100;
  D.deps.forEach(d=>{d.aj=[]});
  // round 85: horómetro de dos salidas de ayer (la segunda con aviso: salida menor que el regreso anterior)
  {const h0=D.deps.find(x=>x.id==='9000'),h1=D.deps.find(x=>x.id==='9001');if(h0)h0.hm=[{barco:'Huracán',s:1236.2,r:1239.8,h:3.6}];if(h1){h1.hm=[{barco:'Huracán',s:1239.1,r:1242.4,h:3.3}];h1.alerts=(h1.alerts?h1.alerts+' | ':'')+'Horómetro: salida menor que el regreso anterior (Huracán)'}}
  {const h9=D.deps.find(x=>x.id==='9000');if(h9){h9.rev=null;h9.alerts=(h9.alerts?h9.alerts+' | ':'')+'Horómetro: 16 h de motor en un tour de 3 h (Huracán) | Horómetro: salió en 1,239 h y el último regreso fue 1,236.2 h (Huracán)'}} // round 109 demo
  // round 132 demo = the owner's real cases of 22 Dec: two boats (one without reading) and 3.6 h of engine in a 3 h tour
  {const q=D.deps.find(x=>x.id==='9000'),z=D.deps.find(x=>x.id==='9002'),pr=(c,a,r,g,h)=>({cer:c,agu:a,ref:r,gas:g,hie:h});
   if(q){q.barco='ponton';q.fp=14;q.bit='Completa';q.out=pr(32,16,16,40,2);q.back={cer:20,agu:14,ref:0};q.crew=q.crew.filter(c=>!c.ext);
    q.bb=[{barco:'El Cormorán',pk:'397966437',ida:1,reg:1,out:pr(16,8,8,20,1),back:{cer:10,agu:7,ref:0},fp:8},{barco:'El Rey',pk:'397997566',ida:1,reg:1,out:pr(16,8,8,20,1),back:{cer:10,agu:7,ref:0},fp:6}];
    q.hm=[{barco:'El Rey',s:1397,r:1416,h:19}];q.alerts='Falta horómetro de salida y regreso (El Cormorán) | Horómetro: 19 h de motor en un tour de 3 h (El Rey) · ¿faltó el punto? 139.7 → 141.6'}
   if(z){z.rev=null;z.barco='ponton';if(z.costs)z.costs.f=80;z.bit='Completa';z.out=pr(12,4,4,20,1);z.back={cer:4,agu:2,ref:4};z.fp=4;z.crew=z.crew.filter(c=>!c.ext);z.hm=[{barco:'La Flaca',s:2273.7,r:2277.3,h:3.6}];z.alerts='Horómetro: 3.6 h de motor en un tour de 3 h (La Flaca)'}}
  // round 146 demo: one departure with things to fix (no boat, crew without role) and things to confirm; 9000 / 9002 only have things to confirm
  {const f=D.deps.find(x=>x.id==='9001');if(f){f.rev=null;f.res=[];f.alerts='Regreso mayor que salida: Agua 1 → 4 | '+f.alerts;if(f.crew[1])f.crew[1]=Object.assign({},f.crew[1],{r:''})}}
  const d0=D.deps.find(x=>x.id==='9000'),d3=D.deps.find(x=>x.id==='9003'),mkAj=(id,tipo,persona,concepto,monto,motivo,por,at)=>({id:id,tipo:tipo,persona:persona,concepto:concepto,monto:monto,motivo:motivo,por:por,creado:addDays(-1)+' '+at,cid:id});
  d0.aj.push(mkAj('AS1','pago',d0.crew[0].n,'Día festivo',150,'Fin de semana largo','Jesús','18:10'),mkAj('AS2','costo','','Hielo extra',90,'2 bolsas más para la fiesta','Jesús','18:12'));
  d3.aj.push(mkAj('AS3','pago',d3.crew[0].n,'Cancelación 50%',225,'Tour cancelado por lluvia, se paga la mitad','Jesús','17:40'),mkAj('AS4','pago',d3.crew[1].n,'Descuento',-50,'Llegó tarde','Omri','17:45'));
  D.deps.forEach(d=>{if(d.costs&&d.costs.f&&!d.fp)d.fp=d.costs.f/18});  // round 120: personas con fruta (18 por persona en el demo)
  D.deps.forEach(d=>{const t=sumAj(d.aj);if(d.costs&&t){d.costs.tot=Math.round((d.costs.tot+t)*100)/100;d.costs.aj=t}else if(d.costs)d.costs.aj=0});
  D.deps.forEach(d=>{if(d.costs){d.costs.ext=d.crew.filter(c=>c.ext).map(c=>({barco:c.bc||'',empresa:c.emp||'',persona:c.who||'',monto:c.monto==null?null:c.monto,src:c.src||'',clave:'capitan externo',id:c.rid||'',cid:'',pend:c.monto==null}));d.costs.adic=Math.round((d.costs.ca-d.costs.ext.reduce((a,x)=>a+(x.monto||0),0))*100)/100}});
  D.calls=0;D.staleOnce=true;D.config={semana_inicio:'lunes',semana_pago:'lunes',dia_pago:'martes'};
}
init();

// round 17: users (PINs never leave the stub) + pay history for the Eventuales period view
D.users=[{nombre:'Omri',pin:'0000',rol:'admin',activo:true,puesto:'director',reporta:''},{nombre:'Carlos Navarro',pin:'1111',rol:'op',activo:true,puesto:'coordinador',reporta:'Omri'},{nombre:'Jesús',pin:'3333',rol:'op',activo:true,puesto:'coordinador',reporta:'Omri'},{nombre:'Angelica',pin:'4444',rol:'op',activo:true,puesto:'asistente',reporta:'Jesús'},{nombre:'Pedro Chan',pin:'5555',rol:'op',activo:true,puesto:'asistente',reporta:'Jesús'},{nombre:'Ignacio Arceo',pin:'6666',rol:'op',activo:true,puesto:'asistente',reporta:'Jesús'}];
const who=pin=>D.users.find(u=>u.activo&&String(u.pin)===(/^S1\./.test(String(pin))?String(pin).split('.')[2]:String(pin)))||D.users[0];
// ---------- configuración avanzada (demo) ----------
const isOwner=pin=>{const u=who(pin);return u.rol==='admin'&&u.nombre==='Omri'};
const CFG={set:true,code:'123456',bad:0,lock:false,tok:'',pending:false,seq:2,
 items:[{pk:'244132',nombre:'Private Boat Tour',tipo:'privado',barco:'ponton',fields:['1463805'],estado:'OK'},{pk:'258806',nombre:'Bacalar Lagoon Boat Tour',tipo:'compartido',barco:'ponton',fields:[],estado:'OK'},{pk:'337344',nombre:'Velero Monocasco [HBTS]',tipo:'privado',barco:'monocasco',fields:['1463805'],estado:'Nuevo – revisar'},{pk:'244134',nombre:'Sunrise Paddleboard Tour',tipo:'compartido',barco:'sup',fields:[],estado:'OK'}],
 campos:[{clave:'2024634',nombre:'Vino',uso:'producto',prod:'vin',estado:'OK',ejemplo:'2',en:'Private Boat Tour'},{clave:'2021180',nombre:'Hora extra (staff)',uso:'hora extra',prod:'',estado:'OK',ejemplo:'1',en:''},{clave:'1889802',nombre:'Number of people',uso:'personas',prod:'',estado:'OK',ejemplo:'4',en:''},{clave:'2026466',nombre:'Traslado ida',uso:'traslado',prod:'',estado:'OK',ejemplo:'true',en:''}],
 tipos:[{clave:'1331886',nombre:'OPS · Salida',uso:'ops salida',estado:'OK'},{clave:'1332005',nombre:'OPS · Regreso',uso:'ops regreso',estado:'OK'},{clave:'1105001',nombre:'Adult',uso:'pax',estado:'OK'}],
 roles:[{clave:'11',nombre:'Capitan',nombreRol:'Capitán',tarifa:'capitan',estado:'OK'},{clave:'12',nombre:'Marinero',nombreRol:'Marinero',tarifa:'marinero',estado:'OK'},{clave:'13',nombre:'Guia',nombreRol:'Guía',tarifa:'guia',estado:'Nuevo – revisar'}],
 hist:[{id:2,fecha:addDays(-1)+' 16:40',por:'Omri',sec:'items',clave:'244132',nombre:'Private Boat Tour',campo:'barco',antes:'catamaran',despues:'ponton',rev:true},{id:3,fecha:addDays(-1)+' 16:42',por:'Omri',sec:'config',clave:'semana_pago',nombre:'Semana de pago de eventuales',campo:'valor',antes:'lunes',despues:'jueves',rev:true},{id:4,fecha:addDays(0)+' 09:05',por:'Omri',sec:'conceptos',clave:'pago:Bono',nombre:'Bono',campo:'monto',antes:'',despues:'300',rev:false}]};
if(/[?&]nocode/.test(location.search))CFG.set=false;   // round 94: ?nocode shows the create-code flow
const cfgTok=()=>{CFG.tok='tok'+Date.now();return {token:CFG.tok,segundos:21600}};
const cfgChk=(pin,tok)=>{if(!isOwner(pin))throw new Error('No disponible para tu usuario');if(!tok||tok!==CFG.tok)throw new Error('Sesión de configuración vencida. Ingresa el código otra vez.')};
function cfgSet(sec,clave,campo,valor){
  let row,nombre,antes;
  if(sec==='config'){nombre=clave==='semana_pago'?'Semana de pago de eventuales':'Semana del reporte de stock';antes=D.config[clave];D.config[clave]=valor}
  else{const l={items:CFG.items,campos:CFG.campos,tipos:CFG.tipos,roles:CFG.roles}[sec];row=l.find(x=>(x.pk||x.clave)===clave);if(!row)throw new Error('No encontré esto en la lista (¿ya cambió?). Actualiza la app.');nombre=row.nombre;
    if(campo==='fields'){antes=row.fields.join(',');row.fields=String(valor).split(',').filter(Boolean)}
    else if(sec==='campos'&&campo==='uso'){antes=row.uso==='producto'?'producto:'+row.prod:row.uso;if(/^producto:/.test(valor)){row.uso='producto';row.prod=valor.slice(9)}else{row.uso=valor;row.prod=''}}
    else{antes=row[campo];row[campo]=valor}}
  if(String(antes)===String(valor))return {ok:true,changed:false};
  CFG.hist.push({id:++CFG.seq+10,fecha:addDays(0)+' '+hm(),por:'Omri',sec:sec,clave:clave,nombre:nombre,campo:campo,antes:String(antes),despues:String(valor),rev:true});CFG.pending=true;
  return {ok:true,changed:true,rebuildPending:true}}

const usersOut=()=>D.users.map(u=>({nombre:u.nombre,rol:u.rol,activo:u.activo,puesto:u.puesto||'',reporta:u.reporta||''}));
(function history(){
  // ~9 weeks of earlier departures per person (deterministic) → rows like the Eventuales tab: {d, av, n, r, tot}; Pagos for every completed pay week, paid 7 days after the week starts (some people still owed)
  D.evHist=[];D.pagos=[];
  const names=[['Juan Pérez','Capitán',450],['Mauricio Canul','Capitán',450],['Luis Martínez','Marinero',300],['Pedro Chan','Marinero',300],['Ignacio Arceo','Guía',250],['Ana Rosado','Guía',250],['Carlos Pech','Instructor líder',400]];
  for(let off=-63;off<=-2;off++){const d=addDays(off);
    names.forEach((x,j)=>{const k=(Math.abs(off)*7+j*5)%11;if(k<4){const n=1+(k%2);for(let t=0;t<n;t++)D.evHist.push({d:d,av:'h'+off+'-'+j+'-'+t,n:x[0],r:x[1],tot:x[2]+(k===3?100:0)})}})}
  const ws0=wkStartOf(addDays(0)),earn={};
  D.evHist.forEach(e=>{const w=wkStartOf(e.d);const k=w+'|'+e.n;earn[k]=(earn[k]||0)+e.tot});
  Object.keys(earn).forEach((k,i)=>{const [w,n]=k.split('|');if(w>=ws0)return;if(i%6===5)return;const pd=addDays(Math.round((new Date(w+'T12:00:00')-new Date(addDays(0)+'T12:00:00'))/864e5)+7);if(pd>addDays(0))return;D.pagos.push({n:n,m:earn[k],d:pd})});
})();
function evReport(desde,hasta){
  if(hasta<desde){const t=desde;desde=hasta;hasta=t}
  const R=n=>Math.round(n*100)/100,by={},get=n=>by[n]||(by[n]={n:n,roles:{},dates:{},av:{},ganado:0,pagado:0,lines:[],pagos:[]});
  const rows=D.evHist.slice();
  D.deps.forEach(dep=>{if(dep.date>addDays(0))return;dep.crew.forEach(c=>{if(c.ext||!c.pay.tot)return;rows.push({d:dep.date,av:dep.id,n:c.n,r:c.r,tot:c.pay.tot,h:dep.time,item:dep.item})});(dep.aj||[]).forEach(a=>{if(a.tipo==='pago')rows.push({d:dep.date,av:dep.id,n:a.persona,r:'',tot:a.monto,adj:true,h:dep.time,item:dep.item,aj:a.concepto})})});
  rows.forEach(e=>{if(e.d<desde||e.d>hasta)return;const o=get(e.n);if(!e.adj){o.dates[e.d]=1;o.av[e.av]=1;if(e.r)o.roles[e.r]=1}o.ganado+=e.tot;o.lines.push({d:e.d,h:e.h||'09:00',item:e.item||'Bacalar Lagoon Boat Tour',av:e.av,rol:e.adj?'':e.r,dur:0,hx:0,tr:0,tot:e.tot,aj:e.adj?e.aj:''})});
  D.pagos.forEach(p=>{if(p.d<desde||p.d>hasta)return;const o=get(p.n);o.pagado+=p.m;o.pagos.push({d:p.d,m:p.m})});
  const out=Object.keys(by).map(n=>{const o=by[n];return {n:n,roles:Object.keys(o.roles),dias:Object.keys(o.dates).length,salidas:Object.keys(o.av).length,ganado:R(o.ganado),pagado:R(o.pagado),pendiente:R(o.ganado-o.pagado),lines:o.lines.sort((a,b)=>(a.d+a.h).localeCompare(b.d+b.h)),pagos:o.pagos}}).sort((a,b)=>b.ganado-a.ganado||a.n.localeCompare(b.n));
  const t={personas:out.length,salidas:0,ganado:0,pagado:0,pendiente:0};out.forEach(r=>{t.salidas+=r.salidas;t.ganado+=r.ganado;t.pagado+=r.pagado;t.pendiente+=r.pendiente});
  ['ganado','pagado','pendiente'].forEach(k=>{t[k]=R(t[k])});
  return {ok:true,desde:desde,hasta:hasta,rows:out,totals:t};
}
// ---------- Reporte semanal (ronda 38): the report body is computed at build time by the real server code (tests/build-demo.js) ----------
const RPT={closed:{},meet:{'2026-11-30':{notas:'Revisar gasolina del pontón.\nBarco externo San Ángel: renegociar renta.',acuerdos:'1. Comprar café a granel (Jesús)\n2. Mantenimiento preventivo Huracán antes del 15 dic'}},
 view(me,l){const B=window.__DEMO_REPORT||{},cur=B.lunes,wk=[];for(let i=0;i<8;i++){const d=new Date(cur+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-7*i);const k=d.toISOString().slice(0,10);wk.push({lunes:k,label:'sem '+Number(k.slice(8))+' '+['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'][Number(k.slice(5,7))-1],estado:RPT.closed[k]?'cerrada':'abierta'})}
  l=l||cur;const m=RPT.meet[l]||{notas:'',acuerdos:''},c=RPT.closed[l],o=JSON.parse(JSON.stringify(B));o.lunes=l;o.label=(wk.find(x=>x.lunes===l)||wk[0]).label;
  o.estado=c?'cerrada':'abierta';o.cerradoPor=c?c.por:'';o.cerrado=c?c.at:'';o.notas=m.notas;o.acuerdos=m.acuerdos;o.semanas=wk;o.admin=me.rol==='admin';o.terminada=true;o.ok=true;if(c)o.gate={n:0,deps:[],ok:true,conteo:{req:false,done:true,falta:false,texto:''}};return o}};

// ---------- round 86: tareas, equipo, incidencias (demo) ----------
{
  const low=x=>String(x||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
  D.low=low;
  D.t86=me=>{const o=[],n=D.tareas.filter(t=>t.vencida&&low(t.persona)===low(me.nombre)).length;if(n)o.push({nivel:'warn',tipo:'tareas',texto:n+(n===1?' tarea vencida':' tareas vencidas'),rol:'todos'});
    if(['director','coordinador'].indexOf(me.puesto)>=0)D.incs.forEach(x=>{if(x.origen==='fareharbor'&&x.estado==='pendiente'&&!x.personas.length){const d=D.deps.find(z=>z.id===x.av);o.push({nivel:'info',tipo:'incidencia',texto:'Incidencia nueva: '+(d?d.item:'general'),rol:'todos',iid:x.id})}});return o};
  D.subs=nm=>{const me=D.users.find(u=>low(u.nombre)===low(nm));if(me&&me.puesto==='director')return D.users.filter(u=>u!==me&&u.activo).map(u=>u.nombre);const out=[],seen={};seen[low(nm)]=1;let fr=[low(nm)];while(fr.length){const nx=[];D.users.forEach(u=>{const b=low(u.reporta);if(u.activo&&b&&fr.indexOf(b)>=0&&!seen[low(u.nombre)]){seen[low(u.nombre)]=1;out.push(u.nombre);nx.push(low(u.nombre))}});fr=nx}return out};
  const sun=(()=>{const d=new Date(addDays(0)+'T12:00:00Z'),k=(7-d.getUTCDay())%7;return addDays(k)})(), mon=(()=>{const d=new Date(addDays(0)+'T12:00:00Z'),k=(8-d.getUTCDay())%7||7;return addDays(k)})();
  const T=(id,persona,tipo,nombre,o)=>Object.assign({id:id,tipo:tipo,nombre:nombre,persona:persona,por:'Omri',vence:'',repetir:'',hora:'',periodo:'',due:'',done:false,doneAt:'',doneBy:'',vencida:false,auto:false},o||{});
  const R=(id,persona,nombre,rep,hora,done)=>T(id,persona,'responsabilidad',nombre,{repetir:rep,hora:hora,due:(rep==='diario'?addDays(0):rep==='semanal:domingo'?sun:mon)+(hora?' '+hora:''),done:!!done,doneAt:done?addDays(0)+' '+done:'',doneBy:done?persona:''});
  D.tareas=[
    T('TA1','Omri','tarea','Renovar permiso náutico de Huracán',{vence:addDays(-2),vencida:true}),
    R('TA2','Omri','Revisar ventas del día','diario','', '08:05'),R('TA3','Omri','Revisar costos del día','diario','','08:40'),R('TA4','Omri','Revisar incidencias','diario','',''),R('TA5','Omri','Reporte semanal','semanal:lunes','10:00',''),
    T('TA6','Omri','tarea','Pagar renta de la bodega',{vence:addDays(1)}),T('TA7','Omri','tarea','Llamar al contador',{vence:addDays(5)}),
    R('TB1','Jesús','Inventario completo','semanal:domingo','17:00',''),R('TB2','Jesús','Revisar bitácoras del día','diario','21:00',''),
    T('TB3','Jesús','tarea','Confirmar hielo con el proveedor',{vence:addDays(-1),vencida:true}),T('TB4','Jesús','tarea','Revisar chalecos salvavidas',{vence:addDays(3)}),
    R('TC1','Carlos Navarro','Cerrar caja del día','diario','20:00','09:30'),T('TC2','Carlos Navarro','tarea','Cotizar pintura para El Rey',{vence:addDays(3)}),
    R('TD1','Angelica','Confirmar reservas de mañana','diario','', '09:10'),T('TD2','Angelica','tarea','Enviar reporte de ocupación',{vence:addDays(-3),vencida:true}),T('TD3','Angelica','tarea','Actualizar lista de hoteles',{vence:addDays(4)}),
    R('TE1','Pedro Chan','Revisar combustible de los barcos','diario','', '07:20'),
    R('TF1','Ignacio Arceo','Lavar los chalecos','semanal:domingo','', ''),
    // round 111
    T('TB5','Pedro Chan','tarea','Comprar hielo extra para Año Nuevo',{por:'Jesús',vence:addDays(1),done:true,doneAt:addDays(0)+' 18:20',doneBy:'Pedro Chan',aviso:'revisar',revisor:'Jesús',rev:'revisar'}),
    T('TB6','Angelica','tarea','Ordenar bodega de bebidas',{por:'Jesús',vence:addDays(0),done:true,doneAt:addDays(0)+' 16:05',doneBy:'Angelica',aviso:'revisar',revisor:'Jesús',rev:'revisar',foto:'https://drive.google.com/'}),
    T('TB7','Jesús','tarea','Cotizar motor nuevo para El Rey',{vence:addDays(3),detalles:'Necesito 2 cotizaciones antes del viernes',subs:[{t:'Pedir cotización Yamaha',h:true},{t:'Pedir cotización Suzuki',h:false},{t:'Mandar comparación a Omri',h:false}],origen:'reunion',aviso:'revisar',revisor:'Omri'}),
    T('TB8','Jesús','tarea','Llamar a Valentín por reserva #397342426',{vence:addDays(0)}),
    T('TB9','Jesús','tarea','Pedir a los capitanes el horómetro',{por:'Jesús'}),
    T('TB10','Pedro Chan','tarea','Pintar barandal del muelle',{por:'Jesús',vence:addDays(-3),vencida:true}),
    Object.assign(R('TB11','Jesús','Revisión del muelle','semanal:domingo','',''),{subs:[{t:'Tablones sueltos o rotos',foto:false},{t:'Cuerdas y amarres',foto:false},{t:'Foto general del muelle',foto:true},{t:'Defensas (llantas) en su lugar',foto:false},{t:'Escalera de nado',foto:true},{t:'Basura y limpieza',foto:false},{t:'Luces del muelle',foto:false},{t:'Extintor y salvavidas',foto:false}],chk:[{t:'Tablones sueltos o rotos',foto:false,h:true,url:''},{t:'Cuerdas y amarres',foto:false,h:true,url:''},{t:'Foto general del muelle',foto:true,h:true,url:'https://drive.google.com/'},{t:'Defensas (llantas) en su lugar',foto:false,h:false,url:''},{t:'Escalera de nado',foto:true,h:false,url:''},{t:'Basura y limpieza',foto:false,h:false,url:''},{t:'Luces del muelle',foto:false,h:false,url:''},{t:'Extintor y salvavidas',foto:false,h:false,url:''}]}),
    T('TB12','Jesús','tarea','Pedir uniformes nuevos',{vence:addDays(8),origen:'ia'})
  ];
  D.tareas.forEach(t=>{t.detalles=t.detalles||'';t.subs=t.subs||[];if(t.tipo==='responsabilidad'&&!t.chk)t.chk=[];t.aviso=t.aviso||'';t.revisor=t.revisor||'';t.origen=t.origen||'';t.rev=t.rev||'';t.nota=t.nota||'';t.foto=t.foto||'';t.autoK=/^revisar bit/i.test(t.nombre)?'bitacoras':/^inventario completo/i.test(t.nombre)?'inventario':''});
  D.incs=[
    {id:'IN1',origen:'app',av:'9000',texto:'Se rompió un remo durante el tour. El cliente no tuvo problema.',personas:['Juan Pérez'],por:'Jesús',resolucion:'',costo:450,cobrar:'Juan Pérez',estado:'pendiente',creada:-1,barcos:['Huracán']},
    {id:'IN2',origen:'fareharbor',av:'9000',texto:'Faltó agua fría a bordo, el cliente lo comentó al bajar.',personas:[],por:'FareHarbor',resolucion:'',costo:null,cobrar:'',estado:'pendiente',creada:-1,barcos:['Huracán','Barracuda']},
    {id:'IN3',origen:'app',av:'',texto:'Golpe leve al muelle al atracar. Hay que pintar el costado.',personas:['Juan Pérez'],por:'Carlos Navarro',resolucion:'',costo:750,cobrar:'Juan Pérez',estado:'pendiente',creada:-3,barcos:['El Rey']},
    {id:'IN4',origen:'app',av:'9001',texto:'Marinero llegó 20 minutos tarde a la salida.',personas:['Pedro Chan'],por:'Jesús',resolucion:'Hablé con él, no se repite.',costo:null,cobrar:'',estado:'resuelta',resuelta:1,resueltaPor:'Jesús',creada:-1}
  ];
}
// ---------- API ----------
const ACCD={ses:[{sid:'s1',d:'iPhone',creada:Date.now()-9e8,uso:Date.now()-2e5,pk:true,yo:true},{sid:'s2',d:'Computadora',creada:Date.now()-9e8,uso:Date.now()-9e7,pk:false,yo:false}]};
const accR=n=>{const u=D.users.find(x=>x.nombre===n);return {ok:true,tok:'S1.demo.'+u.pin,tk:'9.9',reto:'AAAA',pk:'',nombre:u.nombre,rol:u.rol,puesto:u.puesto,perms:D.perms,cfgAv:n==='Omri'}};
const API={
 accEntrar:p=>{if(p.clave!=='demo1234')throw new Error('Correo o contraseña incorrectos');return accR('Omri')},accPedirCodigo:()=>({ok:true}),accVerCodigo:p=>{if(p.codigo!=='482715')throw new Error('Código incorrecto o vencido');return {ok:true,paso:'x',nombre:'Omri'}},accNuevaClave:()=>accR('Omri'),
 accAbrirClave:(c,k)=>{if(k!=='demo1234')throw new Error('Contraseña incorrecta');return {ok:true,tk:'9.9',reto:'AAAA'}},accPkCrear:()=>({ok:true,pk:'AAAA',tk:'9.9',reto:'AAAA'}),accPkAbrir:()=>({ok:true,tk:'9.9',reto:'AAAA'}),accReto:()=>({ok:true,reto:'AAAA'}),accSalir:()=>({ok:true}),accCambiarClave:()=>({ok:true}),
 accDe:(p,n)=>({ok:true,nombre:n||'Omri',tel:'529830000000',correo:'nombre@correo.com',clave:n!=='Pedro Chan',disp:n==='Pedro Chan'?[]:ACCD.ses.map(x=>Object.assign({},x,{yo:x.yo&&(!n||n==='Omri')}))}),accCerrar:(p,sid)=>{ACCD.ses=ACCD.ses.filter(x=>x.sid!==sid);return API.accDe(p)},accGuardar:(p,x)=>API.accDe(p,x.nombre),accInvitar:(p,n)=>({ok:true,codigo:'482715',tel:'529830000000',txt:'Hola, '+n+'. Tu código es 482715.'}),accPin:()=>({ok:true,off:false,faltan:['Pedro Chan']}),
 login:(pin)=>{const u=D.users.find(x=>x.activo&&String(x.pin)===String(pin));return u?{ok:true,nombre:u.nombre,rol:u.rol,puesto:u.puesto||'',perms:D.perms,cfgAv:u.rol==='admin'&&u.nombre==='Omri'}:{ok:false}},
 getData:(pin,from,to)=>{const me=who(pin);
   const today=addDays(0);D.calls++;
   const stale=D.staleOnce;D.staleOnce=false;
   return JSON.parse(JSON.stringify({ok:true,user:{nombre:me.nombre,rol:me.rol,cfgAv:me.rol==='admin'&&me.nombre==='Omri',puesto:me.puesto||''},equipo:D.users.filter(u=>u.activo).map(u=>({nombre:u.nombre,puesto:u.puesto||'',reporta:u.reporta||''})),tareas:D.tareas.filter(t=>[me.nombre].concat(D.subs(me.nombre)).map(D.low).indexOf(D.low(t.persona))>=0||D.low(t.revisor)===D.low(me.nombre)),incidencias:(['director','comercial','coordinador','administracion'].indexOf(me.puesto)>=0?D.incs.map(x=>{const d=D.deps.find(z=>z.id===x.av);const o=Object.assign({},x,{fecha:d?d.date:addDays(x.creada||0),item:d?d.item:'',resuelta:x.estado==='resuelta'?addDays(x.resuelta||0)+' 10:15':'',resueltaPor:x.resueltaPor||'',foto:'',cid:x.cid||''});o.creada=addDays(x.creada||0)+' 09:30';return o}):[]),perms:D.perms,today:today,now:hm(),desde:from||addDays(-21),hasta:to||addDays(7),
     items:D.items,purchases:D.purchases,moves:D.moves,priceLog:D.priceLog,deps:D.deps,rates:D.rates,paid:D.paid,weekly:D.weekly,externos:D.externos,control:D.control,
     fhRead:true,boats:['Huracán','Barracuda','El Rey','La Flaca','General'],tours:D.tours,conceptos:me.rol==='admin'?D.conceptos:D.conceptos.filter(c=>c.a),staff:D.staff,rentasSug:D.rentasSug,comidas:D.comidas,fh:D.fh,pend:D.pend,salud:D.salud.concat(D.perms[me.puesto||me.rol]&&D.perms[me.puesto||me.rol].reviews?[{nivel:'warn',tipo:'reviews',rol:'todos',texto:'2 reviews por marcar'}]:[],D.t86(me),window.__DEMO_AVISOS||[],(me.nombre==='Omri'&&D.moves.some(m=>m.nc==='solicitado'))?[{nivel:'warn',tipo:'ajnc',texto:'Autorizar ajuste: Cerveza −60',rol:'admin',k:'seed-aj-2',rw:12,rg:1,aj:{i:'cer',nombre:'Cerveza',q:-60,units:'latas',valor:1050,mot:'Merma',nota:'Se rompió una caja en el muelle y se perdieron 60 latas',por:'Jesús',d:addDays(-5)}}]:[]),activos:window.__DEMO_ND||null,feedback:D.feedback,rvMes:D.perms[me.puesto||me.rol]&&D.perms[me.puesto||me.rol].reviews&&me.puesto!=='comercial'?{[addDays(0).slice(0,7)]:{'Juan Pérez':{n:4,mxn:125},'Pedro Chan':{n:2,mxn:75},'Luis Martínez':{n:3,mxn:125},'Ignacio Arceo':{n:3,mxn:125}}}:null,fhOk:true,config:D.config,stale:stale,rebuildPending:false,fhRead:true}));
 },
 reporteMensual:(pin,mes)=>{const R=window.__DEMO_REPMES||{},ks=Object.keys(R);return R[mes]||R[ks[0]]},
 reporteSemanal:(pin,l)=>Object.assign(RPT.view(who(pin),l),{flota:window.__DEMO_FLOTA||null}),
 getActivos:()=>JSON.parse(JSON.stringify(window.__DEMO_ACT)),
 // ronda 134: estadísticas por mes e inventario (valores de ejemplo)
 activosStats:(pin,m)=>{const A=window.__DEMO_ACT.activos,o={},mes=m||new Date(Date.now()-5*36e5).toISOString().slice(0,7);A.forEach((a,i)=>{o[a.id]={mant:i%3?0:1850};if(['velero','catamaran','ponton','hobie'].indexOf(a.tipo)>=0)Object.assign(o[a.id],{ingreso:88884-i*3100,gastos:i%3?0:1850,efic:i%3?null:Math.round((88884-i*3100)/1850*100)/100,tours:33-i,pax:204-i*7,paxProm:6.2,horas:92,motor:i%2?null:8.5,gasMxn:8828,gasL:368,gasLh:4})});if(mes.length===4)Object.values(o).forEach(x=>{['ingreso','tours','pax','horas','gasMxn','gasL'].forEach(k=>{if(x[k])x[k]=Math.round(x[k]*1.4)});x.mant=x.mant*2+1200;if('gastos' in x){x.gastos=x.mant;x.efic=Math.round(x.ingreso/x.mant*100)/100}});return {ok:true,mes,hasta:'',stats:o}},
 getInventario:(pin,id)=>{window.__INV=window.__INV||{};return JSON.parse(JSON.stringify(window.__INV[id]=window.__INV[id]||{ok:true,activoId:id,fecha:'2026-12-21',por:'Angelica',items:[['Seguridad','Chalecos adulto',14,13],['Seguridad','Chalecos niño',4,4],['Seguridad','Extintor',1,1],['Seguridad','Botiquín',1,1],['Navegación','Ancla',1,1],['Navegación','Cabos',4,4],['A bordo','Hielera',1,1],['A bordo','Bocina',1,1]].map((x,i)=>({id:'INd'+i,cid:'',grupo:x[0],nombre:x[1],cant:x[2],hay:x[3],falta:x[2]-x[3],foto:'',mini:''}))}))},
 saveInventario:(pin,p)=>{const D=window.__INV[p.activoId],x=D.items.find(z=>z.id===p.id);if(x)Object.assign(x,{nombre:p.nombre,cant:p.cantidad,grupo:p.grupo},p.completo||x.cant!==p.cantidad?{hay:p.cantidad,falta:0}:{},p.mini?{mini:p.mini}:{});else D.items.push({id:'INn'+D.items.length,cid:p.cid,grupo:p.grupo,nombre:p.nombre,cant:p.cantidad,hay:p.cantidad,falta:0,foto:'',mini:p.mini||''});return {ok:true}},
 quitarInventario:(pin,id)=>{Object.values(window.__INV).forEach(D=>{D.items=D.items.filter(x=>x.id!==id)});return {ok:true}},
 revisarInventario:(pin,p)=>{const D=window.__INV[p.activoId];p.items.forEach(y=>{const x=D.items.find(z=>z.id===y.id);x.hay=Math.min(y.hay,x.cant);x.falta=x.cant-x.hay});return {ok:true}},
 getMantenimiento:()=>JSON.parse(JSON.stringify(window.__DEMO_MANT)),
 addCorrectivo:(pin,p)=>{if(!(Number(p.costo)>0))throw new Error('Falta el costo');return {ok:true}},costoCorrectivo:()=>({ok:true}),cerrarCorrectivo:()=>({ok:true}),anularCorrectivo:()=>({ok:true}),deshacerPreventivo:()=>({ok:true}),savePreventivo:()=>({ok:true,id:'PVnew'}),quitarPreventivo:()=>({ok:true}),hechoPreventivo:()=>({ok:true,id:'PHnew'}),
 pedirAjusteNC:(pin,k)=>{const m=D.moves.find(x=>x.k===k.k);if(m&&!m.nc)m.nc='solicitado';return {ok:true}},
 autorizarAjusteNC:(pin,k,dec)=>{const m=D.moves.find(x=>x.k===k.k);if(m)m.nc=dec;return {ok:true}},
 saveActivo:()=>({ok:true}),addDocumentoActivo:()=>({ok:true,sinArchivo:true}),anularDocumentoActivo:()=>({ok:true}),getArchivoActivo:()=>({ok:true,name:'documento.png',mime:'image/png',b64:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='}),
 cerrarReporte:(pin,l)=>{const me=who(pin);if(me.rol!=='admin')throw new Error('Solo admin puede cerrar la semana');RPT.closed[l]={por:me.nombre,at:'2026-12-08 08:30'};return RPT.view(me,l)},
 reabrirReporte:(pin,l,m)=>{if(!m)throw new Error('El motivo es obligatorio');delete RPT.closed[l];return RPT.view(who(pin),l)},
 guardarReunion:(pin,l,n,a)=>{RPT.meet[l]={notas:n,acuerdos:a};return {ok:true,notas:n,acuerdos:a}},
 refreshFin:()=>({ran:true}),
 eventualesReport:(pin,a,b)=>evReport(a,b),

 addTarea:(pin,p)=>{const me=who(pin);if(!p.nombre)throw new Error('Escribe el nombre de la tarea');const per=p.persona||me.nombre;if(D.low(per)!==D.low(me.nombre)&&D.subs(me.nombre).map(D.low).indexOf(D.low(per))<0)throw new Error('Solo puedes asignar tareas a ti y a tu equipo');
   if(p.cid&&D.tareas.some(t=>t.cid===p.cid))return {ok:true,dup:true};D.tareas.push({id:'TN'+Date.now()%100000,cid:p.cid||'',tipo:p.tipo||'tarea',nombre:p.nombre,persona:per,por:me.nombre,vence:p.vence||'',repetir:p.repetir||'',hora:p.hora||'',periodo:'',due:'',done:false,doneAt:'',doneBy:'',vencida:false,auto:false});return {ok:true}},
 completarTarea:(pin,p)=>{const t=D.tareas.find(x=>x.id===String(p.id));if(!t)throw new Error('No encontré la tarea');const h=p.hecho!==false;t.done=h;t.doneAt=h?addDays(0)+' '+hm():'';t.doneBy=h?who(pin).nombre:'';if(h)t.vencida=false;if(t.tipo==='tarea')t.rev=h&&t.aviso==='revisar'?(D.low(t.revisor)===D.low(who(pin).nombre)?'aprobada':'revisar'):'';return {ok:true}},
 anularTarea:(pin,id)=>{D.tareas=D.tareas.filter(x=>x.id!==String(id));return {ok:true}},
 revisarTarea:(pin,p)=>{const t=D.tareas.find(x=>x.id===String(p.id));if(!t)throw new Error('No encontré la tarea');if(p.decision==='aprobar')t.rev='aprobada';else{t.done=false;t.rev='regresada';t.nota=p.nota;if(!t.vence||t.vence<addDays(0))t.vence=addDays(0)}return {ok:true}},
 editTarea:(pin,p)=>{const t=D.tareas.find(x=>x.id===String(p.id));if(!t)throw new Error('No encontré la tarea');['nombre','detalles','persona','vence','repetir','hora','aviso','revisor'].forEach(k=>{if(p[k]!==undefined)t[k]=p[k]});if(p.subtareas)t.subs=p.subtareas;return {ok:true}},
 subTarea:(pin,p)=>{const t=D.tareas.find(x=>x.id===String(p.id));if(t&&t.subs[p.i])t.subs[p.i].h=p.hecho!==false;return {ok:true}},
 checkResp:(pin,p)=>{const t=D.tareas.find(x=>x.id===String(p.id));if(t&&t.chk&&t.chk[p.i]){t.chk[p.i].h=p.hecho!==false;if(p.img)t.chk[p.i].url='https://drive.google.com/';t.done=t.chk.every(x=>x.h&&(!x.foto||x.url))}return {ok:true}},
 addIncidencia:(pin,p)=>{if(p.cid&&D.incs.some(x=>x.cid===p.cid))return {ok:true,dup:true};D.incs.unshift({id:'IN'+Date.now()%100000,cid:p.cid||'',origen:'app',av:String(p.av||''),texto:p.texto,personas:p.personas||[],por:who(pin).nombre,resolucion:'',costo:null,cobrar:'',estado:'pendiente',creada:0});return {ok:true}},
 editIncidencia:(pin,p)=>{const x=D.incs.find(z=>z.id===p.id);if(x){['personas','resolucion','cobrar'].forEach(k=>{if(p[k]!==undefined)x[k]=p[k]});if(p.costo!==undefined)x.costo=p.costo===''?null:Number(p.costo)}return {ok:true}},
 resolverIncidencia:(pin,id,ab)=>{const x=D.incs.find(z=>z.id===id);if(x&&ab===true){x.estado='pendiente';x.resuelta='';x.resueltaPor=''}else if(x){x.estado='resuelta';x.resuelta=0;x.resueltaPor=who(pin).nombre}return {ok:true}},
 anularIncidencia:(pin,id)=>{D.incs=D.incs.filter(z=>z.id!==id);return {ok:true}},
 listUsers:(pin)=>({users:usersOut()}),
 saveUser:(pin,p)=>{
   const me=who(pin);if(me.rol!=='admin')throw new Error('Solo el admin puede administrar usuarios');
   const low=x=>String(x||'').trim().toLowerCase(),nom=String(p.nombre||'').replace(/\s+/g,' ').trim(),pinIn=String(p.pinNuevo||'').trim();
   if(!nom)throw new Error('Escribe el nombre');if(pinIn&&!/^\d{4}$/.test(pinIn))throw new Error('El PIN debe tener 4 dígitos');
   const act=p.activo===undefined?true:!!p.activo;let u=p.original?D.users.find(x=>low(x.nombre)===low(p.original)):null,dup=false;
   if(p.original&&!u)throw new Error('No encontré al usuario. Actualiza la lista.');
   if(!p.original){const ex=D.users.find(x=>low(x.nombre)===low(nom));if(ex){if(pinIn&&String(ex.pin)===pinIn&&ex.rol===p.rol)dup=true;else throw new Error('Ya existe un usuario con ese nombre')}if(!pinIn)throw new Error('El PIN debe tener 4 dígitos')}
   const eff=pinIn||(u?u.pin:'');
   if(act&&eff&&D.users.some(x=>x!==u&&x.activo&&String(x.pin)===eff&&!(dup&&low(x.nombre)===low(nom))))throw new Error('Ese PIN ya lo usa otro usuario');
   if(u&&low(u.nombre)===low(me.nombre)&&(!act||p.rol!=='admin'))throw new Error(!act?'No puedes desactivarte a ti mismo':'No puedes quitarte el rol de admin');
   if(!dup){if(u){u.rol=p.rol;u.activo=act;if(p.puesto!==undefined)u.puesto=p.puesto;if(p.reporta!==undefined)u.reporta=p.reporta;if(pinIn)u.pin=pinIn}else D.users.push({nombre:nom,pin:pinIn,rol:p.rol,activo:act,puesto:p.puesto||'',reporta:p.reporta||''})}
   return {ok:true,dup:dup||undefined,users:usersOut()}},
 addCompra:(pin,p)=>{const dup=D.purchases.find(x=>p.cid&&x.cid===p.cid);if(dup)return {ok:true,id:dup.id,dup:true};
   const id='c'+(D.purchases.length+1)+Date.now()%1000;
   D.purchases.push({cid:p.cid||'',id:id,d:p.d,sup:p.sup,lines:p.lines,ticket:p.ticket||'',note:p.note||'',annulled:false,hasta:p.hasta||'',history:[{d:addDays(0),a:'Registrada · '+who(pin).nombre,r:''}]});
   p.lines.forEach(l=>{const it=D.items.find(x=>x.id===l.i);if(it)it.price=l.p;D.moves.push({d:p.d,i:l.i,q:l.q,c:l.p,t:'Compra',ref:p.sup,cid:id,noStock:!it.controlStock})});return {ok:true,id:id}},
 anularCompra:(pin,id,reason)=>{const c=D.purchases.find(x=>x.id===id);if(c){c.annulled=true;c.history.push({d:addDays(0),a:'Anulada',r:reason||''});
   c.lines.forEach(l=>D.moves.push({d:addDays(0),i:l.i,q:-l.q,c:l.p,t:'Compra anulada',ref:reason||'',cid:id}))}return {ok:true}},
 editCompra:(pin,id,p,reason)=>{const c=D.purchases.find(x=>x.id===id);if(c){Object.assign(c,{d:p.d,sup:p.sup,note:p.note,hasta:p.hasta,lines:p.lines});c.history.push({d:addDays(0),a:'Editada',r:reason||''})}return {ok:true}},
 addAjuste:(pin,p)=>{if(p.cid&&D.moves.some(m=>m.k===p.cid))return {ok:true,dup:true};D.moves.push({d:p.d,i:p.i,q:p.q,c:0,t:'Ajuste · '+p.motivo,ref:p.nota||p.motivo,aj:true,mot:p.motivo,nota:p.nota||'',por:who(pin).nombre,k:p.cid||''});return {ok:true}},
 stockReport:(pin,desde,hasta)=>{
   if(hasta<desde){const t=desde;desde=hasta;hasta=t}
   const rows=D.items.filter(i=>i.controlStock).map(i=>{const o={i:i.id,name:i.name,icon:i.icon,group:i.group,unit:i.unit,units:i.units,price:i.price,ini:0,com:0,con:0,aj:0,comV:0,conV:0};
     D.moves.filter(m=>m.i===i.id&&!m.noStock).forEach(m=>{if(m.d<desde)o.ini+=m.q;else if(m.d<=hasta){if(m.t==='Bitácora'){o.con-=m.q;o.conV-=m.q*m.c}else if(/^Compra/.test(m.t)){o.com+=m.q;o.comV+=m.q*m.c}else o.aj+=m.q}});
     o.fin=o.ini+o.com-o.con+o.aj;o.delta=o.fin-o.ini;o.val=Math.round(o.fin*i.price*100)/100;return o});
   const sum=k=>Math.round(rows.reduce((a,r)=>a+r[k],0)*100)/100;
   return {ok:true,desde:desde,hasta:hasta,rows:rows,totals:{consumo:sum('conV'),compras:sum('comV'),valor:sum('val')}}},
 addConteo:(pin,p)=>{Object.keys(p.counts||{}).forEach(i=>{const cur=D.moves.filter(m=>m.i===i&&!m.noStock).reduce((a,m)=>a+m.q,0),df=Number(p.counts[i])-cur;if(df)D.moves.push({d:p.d,i:i,q:df,c:0,t:'Inventario completo',ref:p.nota||''})});return {ok:true}},
 addComida:(pin,p)=>{D.comidas.unshift({d:p.d,n:p.nombre,tipo:p.tipo,q:p.cantidad,nota:p.nota||'',por:who(pin).nombre});return {ok:true}},
 markPaid:(pin,ws,name,monto)=>{D.paid[ws+'|'+name]=addDays(0);D.pagos.push({n:name,m:Number(monto)||0,d:addDays(0)});return {ok:true}},
 markRev:(pin,id,cid)=>{const d=D.deps.find(x=>x.id===id);if(d)d.rev={by:who(pin).nombre,at:hm(),day:addDays(0),hm:hm()};return {ok:true}},
 saveProducto:(pin,p)=>{const i=D.items.findIndex(x=>x.id===p.id);const it=Object.assign({units:p.unit+'s',unitIcon:''},p);
   if(i>=0)D.items[i]=Object.assign(D.items[i],it);else{it.id=(p.name||'prd').toLowerCase().slice(0,3)+D.items.length;D.items.push(it)}return {ok:true}},
 saveTarifa:(pin,row,v)=>{const r=D.rates.find(x=>x.id===row);if(r){r.amt=v.amt;r.pending=false}return {ok:true}},
getReviews:(pin,a,b)=>{const me=who(pin),money=me.puesto!=='comercial',pagos={TA:50,VI:50,GO:50,GY:50},pdesde='2027-01-01';
   const st=l=>{const c=l.filter(r=>parseInt(r.st,10));return {n:l.length,avg:c.length?Math.round(c.reduce((t,r)=>t+parseInt(r.st,10),0)/c.length*100)/100:null,malas:l.filter(r=>parseInt(r.st,10)<=3).length}};
   const L=D.reviews.filter(r=>r.f>=a&&r.f<=b),per={},prev={TA:59,GY:6,GO:12,VI:0,IN:0};
   L.forEach(r=>{if(r.c==='no')return;r.per.concat(r.c?[]:r.du.map(d=>d.sug).filter(p=>r.per.indexOf(p)<0)).forEach(p=>{const x=per[p]=per[p]||{n:p,k:0,pend:0,mxn:0};x.k++;if(r.s==='IN')return;if(!r.c)x.pend++;else if(r.f>=pdesde&&r.per.length)x.mxn+=pagos[r.s]/r.per.length})});
   const out={ok:true,desde:a,hasta:b,dinero:money,pdesde:pdesde,rows:L.slice().sort((x,y)=>(y.f+x.id).localeCompare(x.f+y.id)),sitios:['TA','VI','GO','GY','IN'].map(s=>Object.assign({s:s},st(L.filter(r=>r.s===s)),{prev:prev[s]})).filter(x=>x.n),personas:Object.values(per),equipo:D.reviewCrew,total:st(L),sinTexto:0};
   out.logos=window.__LOGOS||{};out.faltas=money;if(money)out.pagos=pagos;return JSON.parse(JSON.stringify(out))},
 getBonos:(pin,m)=>{const me=who(pin);m=m||addDays(0).slice(0,7);D.faltas=D.faltas||[{id:'FB00001',cid:'z1',f:addDays(-3),p:'Luis Martínez',t:'tarde',d:'',g:false,av:'9001',it:'10:30 · Shared Sailing Tour',rid:'',por:'Omri'},{id:'FB00002',cid:'z2',f:addDays(-1),p:'Ignacio Arceo',t:'nollego',d:'Sin avisar',g:true,av:'',it:'',rid:'',por:'Jesús'}];
   return JSON.parse(JSON.stringify({ok:true,mes:m,pdesde:'2027-01-01',regla:Object.assign({TA:50,GO:50,GY:50,VI:50,f1:50,f2:100,fg:100},D.bonR||{}),quien:['Omri','Jesus'],equipo:D.reviewCrew,rows:D.reviews.filter(r=>r.f.slice(0,7)===m&&r.s!=='IN'&&r.per.length&&(r.c==='auto'||r.c==='sí')&&r.st==='5').map(r=>({id:r.id,s:r.s,f:r.f,tx:r.tx,per:r.per})),marcar:m===addDays(0).slice(0,7)?2:0,faltas:D.faltas.filter(x=>x.f.slice(0,7)===m),puede:/Omri|Jes/.test(me.nombre)}))},
 addFalta:(pin,p)=>{D.faltas.push({id:'FB1'+D.faltas.length,cid:p.cid,f:p.fecha,p:p.persona,t:p.tipo,d:p.det,g:p.grave||p.tipo==='nollego',av:p.av,it:p.it,rid:p.rid,por:who(pin).nombre});return {ok:true}},
 anularFalta:(pin,p)=>{D.faltas=D.faltas.filter(x=>x.id!==p.id);return {ok:true}}, saveBonoRegla:(pin,t,m,v)=>{D.bonR=Object.assign(D.bonR||{},Object.fromEntries(Object.entries(v).map(([k,x])=>[k,+x])));return {ok:true}},
 addReview:(pin,p)=>{D.reviews.unshift({id:'RV9'+D.reviews.length,cid:p.cid,s:'IN',f:addDays(0),st:String(p.st),au:p.au,ti:'',tx:p.tx,to:'',per:p.personas,du:[],c:'',av:p.av,como:p.av?'manual':'',tour:p.tour,pos:[],de:who(pin).nombre});return {ok:true}},
 editReview:(pin,p)=>{const r=D.reviews.find(x=>x.id===p.id);if(!r)throw new Error('No encontré la review');
   if(p.personas!==undefined){r.per=p.personas.slice();r.du=r.du.filter(d=>r.per.indexOf(d.sug)<0)}
   if(p.av!==undefined){r.av=p.av;r.como=p.av?'manual':'no se sabe';r.tour=p.av?(r.pos.find(t=>t.av===p.av)||p.tour||r.tour):null}
   (p.apodos||[]).forEach(a=>{r.du=r.du.filter(d=>d.p!==a.palabra);if(a.persona!=='-'&&r.per.indexOf(a.persona)<0&&p.personas===undefined)r.per.push(a.persona)});
   if(p.cuenta!==undefined)r.c=p.cuenta;else if(!r.c&&r.per.length&&!r.du.length&&parseInt(r.st,10)>=4)r.c='auto';
   return {ok:true,id:r.id,c:r.c}},
 mgEstado:()=>({ok:true,key:false}), mgGuardar:(pin,tok,k)=>({ok:true,key:!!k,correo:'nombre@correo.com'}),
 apifyEstado:()=>({ok:true,key:false}), apifyGuardar:(pin,tok,k)=>({ok:true,key:!!k}),
 savePerm:(pin,rol,perm,val)=>{D.perms[rol][perm]=!!val;return {ok:true}},
 saveTourBarco:(pin,pk,b)=>{const t=D.tours.find(x=>x.pk===String(pk));if(t)t.barco=b;return {ok:true}},
 setConfig:(pin,k,v)=>{const okv=k==='semana_inicio'?(v==='jueves'||v==='lunes'):k==='semana_pago'?['lunes','martes','miercoles','jueves','viernes','sabado','domingo'].includes(v):false;if(!okv)throw new Error('Ajuste inválido');D.config[k]=v;return {ok:true,config:D.config}},
 addFeedback:(pin,p)=>{if(!p.texto||!String(p.texto).trim())throw new Error('Escribe qué pasó');const dup=D.feedback.find(x=>p.cid&&x.cid===p.cid);if(dup)return {ok:true,id:dup.id,dup:true};
   const id='F'+(D.feedback.length+1)+Date.now()%1000;D.feedback.unshift({id:id,cid:p.cid||'',fecha:addDays(0)+' '+hm(),usuario:who(pin).nombre,tipo:p.tipo,texto:p.texto,pantalla:p.pantalla,fechaApp:p.fecha,version:p.version,url:p.img?'https://drive.google.com/demo-captura':'',estado:'Nuevo',notas:''});return {ok:true,id:id}},
 setFeedbackEstado:(pin,id,est,nota)=>{const r=D.feedback.find(x=>x.id===id);if(!r)throw new Error('No encontré el reporte');r.estado=est;if(typeof nota==='string')r.notas=nota;return {ok:true,estado:est}},
 addAjusteSalida:(pin,p)=>{const d=D.deps.find(x=>x.id===String(p.av));if(!d)throw new Error('No encontré la salida');d.aj=d.aj||[];if(p.cid&&d.aj.some(x=>x.cid===p.cid))return {ok:true,dup:true};
   const m=Number(p.monto);if(!isFinite(m)||m===0)throw new Error('El monto debe ser un número distinto de 0');if(p.tipo==='pago'&&!p.persona)throw new Error('Elige la persona');if(!p.concepto)throw new Error('Elige el concepto');
   const id='AS'+Date.now().toString(36);d.aj.push({id:id,tipo:p.tipo,persona:p.tipo==='pago'?p.persona:'',concepto:p.concepto,monto:m,motivo:p.motivo||'',por:who(pin).nombre,creado:addDays(0)+' '+hm(),cid:p.cid||''});
   if(d.costs){d.costs.tot=Math.round((d.costs.tot+m)*100)/100;d.costs.aj=Math.round(((d.costs.aj||0)+m)*100)/100}return {ok:true,id:id}},
 anularAjusteSalida:(pin,id,motivo)=>{if(!String(motivo||'').trim())throw new Error('Escribe el motivo de la anulación');let hit=false;D.deps.forEach(d=>{const i=(d.aj||[]).findIndex(x=>x.id===id);if(i<0)return;hit=true;const m=d.aj[i].monto;d.aj.splice(i,1);if(d.costs){d.costs.tot=Math.round((d.costs.tot-m)*100)/100;d.costs.aj=Math.round(((d.costs.aj||0)-m)*100)/100}});if(!hit)throw new Error('No encontré el ajuste');return {ok:true}},
 addRentaExterna:(pin,p)=>{const d=D.deps.find(x=>x.id===String(p.av));if(!d)throw new Error('No encontré la salida');const m=Number(p.monto);if(!isFinite(m)||m<0)throw new Error('Escribe el monto de la renta (0 o más)');
   d.costs=d.costs||{b:0,g:0,h:0,f:0,des:0,ev:0,ca:0,aj:0,ext:[],adic:0,tot:0,pct:null};d.costs.ext=d.costs.ext||[];if(p.cid&&d.costs.ext.some(x=>x.cid===p.cid))return {ok:true,dup:true};
   const cl=String(p.clave||''),i=cl?d.costs.ext.findIndex(x=>x.clave===cl):-1,old=i>=0&&d.costs.ext[i].monto?d.costs.ext[i].monto:0,id='RE'+Date.now().toString(36);
   const e={barco:p.barco||(i>=0?d.costs.ext[i].barco:''),empresa:p.empresa||(i>=0?d.costs.ext[i].empresa:''),persona:i>=0?d.costs.ext[i].persona:'',monto:m,src:'app',clave:cl,id:id,cid:p.cid||'',pend:false};if(i>=0)d.costs.ext[i]=e;else d.costs.ext.push(e);d.costs.tot=Math.round((d.costs.tot+m-old)*100)/100;return {ok:true,id:id}},
 anularRentaExterna:(pin,id,motivo)=>{if(!String(motivo||'').trim())throw new Error('Escribe el motivo de la anulación');let hit=false;D.deps.forEach(d=>{const ex=(d.costs&&d.costs.ext)||[],i=ex.findIndex(x=>x.id===id);if(i<0)return;hit=true;const e=ex[i];d.costs.tot=Math.round((d.costs.tot-(e.monto||0))*100)/100;if(e.clave){ex[i]=Object.assign({},e,{src:'nota',id:'',cid:'',monto:2700,pend:false})}else ex.splice(i,1)});if(!hit)throw new Error('No encontré la renta');return {ok:true}},
 saveConcepto:(pin,p)=>{if(who(pin).rol!=='admin')throw new Error('Solo el admin puede editar los conceptos');const low=x=>String(x==null?'':x).trim().toLowerCase(),n=String(p.concepto||'').trim();if(!n)throw new Error('Escribe el nombre del concepto');
   let i=p.original?D.conceptos.findIndex(c=>c.t===p.original.tipo&&low(c.n)===low(p.original.concepto)):-1;const same=D.conceptos.findIndex(c=>c.t===p.tipo&&low(c.n)===low(n));if(same>=0&&same!==i){if(i>=0||!p.original)throw new Error('Ya existe ese concepto');i=same}
   const row={n:n,t:p.tipo,m:p.monto===''||p.monto==null?null:Number(p.monto),a:p.activo!==false};if(i>=0)D.conceptos[i]=row;else D.conceptos.push(row);return {ok:true}},
 // ---- Configuración avanzada (round 27): demo code 123456 ----
 fhmEstado:(pin,tok)=>{cfgChk(pin,tok);return {ok:true,key:true,ult:{at:'2026-12-22T23:01:00Z',via:'oficial',n:50,dia:true,ms:9200}}}, fhmQuitar:(pin,tok)=>({ok:true,key:false}),
 fhmProbar:(pin,tok)=>({ok:true,key:true,pasos:[{t:'Conexión',ok:true,d:'FareHarbor aceptó la clave',ms:820},{t:'Resumen de hoy',ok:true,d:'50 reservas · 170 personas',ms:1900},{t:'Elegir una salida',ok:true,d:'Shared Sailing Tour · 14:30 · 9 reservas',ms:640},{t:'Tripulación',ok:true,d:'3 asignaciones · 3 con rol · 1 con nota',ms:700},{t:'Reservas de esa salida',ok:true,d:'Leídas 9 de 9',ms:3100},{t:'Check-in',ok:true,d:'14 con check-in · 0 no show · 18 en total (con bitácora)',ms:0},{t:'Barcos',ok:true,d:'Huracán 8 · Barracuda 6',ms:0},{t:'Campos (bitácora y reservas)',ok:true,d:'17 de 17 reconocidos',ms:210}]}),
 fhLectorEstado:(pin,tok)=>{cfgChk(pin,tok);return {ok:true,on:true,url:'https://script.google.com/macros/s/AKfycbxON1zk8paoSOdzak_b98b8Cs_LQCsVCnsL478-vDiM9FgtF4lKtwp3PEAeghCnKYdSpQ/exec',key:true,ultima:''}},
 fhLectorGuardar:(pin,tok,url,key)=>{cfgChk(pin,tok);return {ok:true,on:!!url,prueba:''}},
 cfgAvEstado:(pin)=>{if(!isOwner(pin))throw new Error('No disponible para tu usuario');return {ok:true,set:CFG.set,bloqueado:CFG.lock}},
 cfgAvUnlock:(pin,code,code2)=>{if(!isOwner(pin))throw new Error('No disponible para tu usuario');
   if(!CFG.set){if(!/^\d{6}$/.test(code||''))throw new Error('El código debe tener exactamente 6 dígitos');if(code!==code2)throw new Error('Los dos códigos no coinciden');CFG.code=code;CFG.set=true;const r=Object.assign({ok:true,creado:true},cfgTok());r.d=API.cfgAvGet(pin,CFG.tok);return r}
   if(code!==CFG.code)throw new Error('Código incorrecto');
   const r=Object.assign({ok:true},cfgTok());r.d=API.cfgAvGet(pin,CFG.tok);return r},
 cfgAvChangeCode:(pin,tok,a,n,n2)=>{cfgChk(pin,tok);if(a!==CFG.code)throw new Error('Código incorrecto');if(!/^\d{6}$/.test(n||''))throw new Error('El código debe tener exactamente 6 dígitos');if(n!==n2)throw new Error('Los dos códigos no coinciden');CFG.code=n;return Object.assign({ok:true},cfgTok())},
 cfgAvGet:(pin,tok)=>{cfgChk(pin,tok);return {ok:true,items:CFG.items,campos:CFG.campos,tipos:CFG.tipos,roles:CFG.roles,conceptos:D.conceptos,config:[{key:'semana_pago',label:'Semana de pago de eventuales',valor:D.config.semana_pago},{key:'dia_pago',label:'Día de pago de eventuales',valor:D.config.dia_pago},{key:'semana_inicio',label:'Semana del reporte de stock',valor:D.config.semana_inicio}],configExtra:[],
   historial:CFG.hist.slice().reverse(),opciones:{tarifas:['capitan','marinero','guia','instructor lider','instructor asistente','externo','ignorar'],barcos:[],tipos:[],prods:[],usosT:[],usosC:[]},rebuildPending:CFG.pending}},
 cfgAvItemCampos:(pin,tok,pk)=>{cfgChk(pin,tok);return {ok:true,campos:[{pk:'1463805',name:'Sailboat (4 hours)',ejemplo:'0'},{pk:'1463814',name:'Sailboat (3 hours)',ejemplo:'2'},{pk:'1889802',name:'Number of people',ejemplo:'4'}]}},
 setConfigAvanzada:(pin,tok,sec,clave,campo,valor)=>{cfgChk(pin,tok);return cfgSet(sec,clave,campo,valor)},
 cfgAvRevertir:(pin,tok,id)=>{cfgChk(pin,tok);const h=CFG.hist.find(x=>x.id===Number(id));if(!h||!h.rev)throw new Error('No encontré ese cambio');return cfgSet(h.sec,h.clave,h.campo,h.antes)},
 setMapeo:(pin,kind,clave)=>{D.pend=D.pend.filter(x=>!(x.kind===kind&&x.clave===clave));return {ok:true,rebuildPending:false}}
};
const WRITES={editReview:1,saveActivo:1,anularDocumentoActivo:1,setConfigAvanzada:1,cfgAvRevertir:1,saveUser:1,addFeedback:1,setFeedbackEstado:1,addCompra:1,addAjuste:1,addConteo:1,markRev:1,markPaid:1,setMapeo:1,addAjusteSalida:1,anularAjusteSalida:1,addRentaExterna:1,anularRentaExterna:1,saveConcepto:1};
window.fetch=function(url,opts){
  let delay=350,fail='';try{delay=Number(localStorage.getItem('demo_delay'))||350;fail=localStorage.getItem('demo_fail')||''}catch(e){}   // demo_delay (ms) / demo_fail ('net' | 'final') para ver "guardando…" y el error
  return new Promise((res,rej)=>setTimeout(()=>{
    let body;try{body=JSON.parse(opts.body)}catch(e){body={}}
    let out;
    if(fail&&WRITES[body.fn]){if(fail==='net'){rej(new TypeError('Failed to fetch'));return}out={ok:false,error:'Producto desconocido'};res({ok:true,status:200,json:()=>Promise.resolve(out)});return}
    try{const f=API[body.fn];if(!f)throw new Error('Función desconocida');out={ok:true,result:f.apply(null,body.args||[])}}
    catch(e){out={ok:false,error:String(e.message||e)}}
    res({ok:true,status:200,json:()=>Promise.resolve(out)});
  },delay));
};
// small unobtrusive label
document.addEventListener('DOMContentLoaded',()=>{
  const l=document.createElement('div');l.textContent='Demo';
  l.style.cssText='position:fixed;bottom:calc(60px + env(safe-area-inset-bottom,0px));left:8px;font:600 10px/1 -apple-system,sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#8a8a90;background:rgba(127,127,135,.16);padding:3px 8px;border-radius:99px;z-index:80;pointer-events:none';
  document.body.appendChild(l);
});
})();

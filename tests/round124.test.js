// Round 124: the installed app really compares its version (APP_VER lives inside the app's closure; the check runs in another script)
const assert=require('assert'),fs=require('fs'),path=require('path');const {loadNew,J,test}=require('./lib');
const html=fs.readFileSync(path.join(__dirname,'..','docs/index.html'),'utf8');
test('round124: version check reads window.APP_VER, which the app sets',()=>{
  assert.ok(/const APP_VER='v\d+';window\.APP_VER=APP_VER;/.test(html));
  assert.ok(/m\[1\]===window\.APP_VER/.test(html)&&!/m\[1\]===APP_VER/.test(html));
});
test('round124: real stored rows of 22 Dec 09:30 (-66234931 Bacalar Lagoon Boat Tour) give three separate bitácoras, two without a departure boat',()=>{
  const {ex}=loadNew(),r=J(ex.boatsFromText_('La Flaca#397893436:S|#397893677:S|#397893819:S|El Rey:-|El Cormorán:-'));
  assert.deepStrictEqual(r.filter(x=>!x.none).map(x=>[x.barco,String(x.pk)]),[['La Flaca','397893436'],['','397893677'],['','397893819']]);
});

import {mkdirSync,copyFileSync,writeFileSync} from 'node:fs'
const path='dist/extension/'
mkdirSync(path,{recursive:true})
for(const f of ['index.html','style.css','app.js','client.js','crypto.js','tools.js','mark.svg'])copyFileSync('ui/'+f,path+f)
writeFileSync(path+'manifest.json',JSON.stringify({
  manifest_version:3,name:'BWU Preview',version:'0.1.0',action:{default_popup:'index.html'},
  permissions:['activeTab','scripting'],commands:{_execute_action:{suggested_key:{default:'Alt+Shift+U'}}}
},null,2))

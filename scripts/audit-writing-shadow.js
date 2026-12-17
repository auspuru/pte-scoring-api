'use strict';

// Read-only reviewer utility. No DB or HTTP access and no model requests.
const fs=require('node:fs/promises');
const path=require('node:path');

async function audit(directory) {
  const entries=await fs.readdir(directory,{withFileTypes:true});
  const files=new Set(entries.filter(f=>f.isFile()).map(f=>f.name));
  const result={complete:0,held:0,unfinished:0,invalid:0,inputTokens:0,outputTokens:0,
    meanIncrease:null,disagreements:{69:0,85:0},rows:[]};
  let increase=0;
  for(const file of [...files].sort()){
    if(!/^[0-9a-f]{64}\.claim$/.test(file)) continue;
    const id=file.slice(0,-6);
    if (files.has(id+'.held')) { result.held++; continue; }
    if (!files.has(id+'.json')) { result.unfinished++; continue; }
    try {
      const row=JSON.parse(await fs.readFile(path.join(directory,id+'.json'),'utf8'));
      const {native,v11,v12}=row;
      const valid=x=>Number.isFinite(x)&&x>=10&&x<=90;
      if(row.version!=='writing-shadow-1.1-1.2-r1' || !valid(native) ||
          ![v11,v12].every(v=>valid(v.raw)&&Math.round(v.raw)===v.display) ||
          v12.raw<v11.raw || v12.raw-v11.raw>4.27500001) throw Error('Invalid score');
      const flags=[69,85].filter(n=>row.boundaries.find(b=>b.target===n)?.disagree);
      const calls=row.audit.flatMap(pass=>pass.usage);
      const sum=key=>calls.reduce((s,c)=>s+(Number.isSafeInteger(c[key])?c[key]:0),0);
      const input=sum('inputTokens'),output=sum('outputTokens');
      result.inputTokens+=input;
      result.outputTokens+=output;
      for(const n of flags)result.disagreements[n]++;
      result.complete++;
      increase+=v12.raw-v11.raw;
      result.rows.push({reference:id.slice(0,16),native,v11:v11.display,v12:v12.display,flags});
    } catch { result.invalid++; }
  }
  if(result.complete)result.meanIncrease=increase/result.complete;
  return result;
}
if(require.main===module) {
  audit(process.argv[2]).then(report=>{
    console.log(JSON.stringify(report,null,2));
    if(report.invalid)process.exitCode=1;
  }).catch(()=>{console.error('Supply a readable private comparison directory.');process.exitCode=1;});
}
module.exports={audit};

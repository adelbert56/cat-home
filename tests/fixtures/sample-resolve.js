/* 試玩樣本 src.html 的 resolve() 原文，只供比對，不要修改 */
function resolve(f,ord,acts){const built=new Set(),all=new Set(base[f]);
 ord.forEach((c,l)=>{const a=acts[c];if(a?.k==='plank'){const g=a.d>0?l:l-1;if(g>=0&&g<5&&!all.has(g)){all.add(g);built.add(g)}}});
 const live=new Set(all);ord.forEach((c,l)=>{const k=acts[c]?.k;if(k==='saw'||k==='sleep'){live.delete(l-1);live.delete(l)}});
 const o=[...ord],steps=[];for(const e of[0,1]){const s=[...live].filter(g=>g%2===e);s.forEach(g=>[o[g],o[g+1]]=[o[g+1],o[g]]);steps.push({gaps:s,order:[...o]})}
 const fish=[];ord.forEach(c=>{const a=acts[c];if(a?.k!=='fish')return;const l=o.indexOf(c),t=l+2*a.d,ok=t>=0&&t<6&&acts[o[t]]?.k!=='sleep';const other=ok?o[t]:null;if(ok)[o[l],o[t]]=[o[t],o[l]];fish.push({c,other,order:[...o]})});
 return{built,all,live,steps,fish,order:o}}

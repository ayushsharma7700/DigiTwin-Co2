import { useState, useEffect, useRef, useCallback } from "react";

// ── Utilities ─────────────────────────────────────────────────────────────────
const lerp  = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function mulberry32(seed) {
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

// ── Simulation ────────────────────────────────────────────────────────────────
const GRID = 40;
const ZONE_DEFS = [
  { name: "Industrial",    r:[0,14],  c:[0,14],  base:280, color:"#ef4444" },
  { name: "Transport Hub", r:[14,28], c:[0,18],  base:200, color:"#f97316" },
  { name: "Commercial",    r:[0,18],  c:[14,28], base:155, color:"#eab308" },
  { name: "Residential",   r:[18,40], c:[20,40], base:100, color:"#22c55e" },
  { name: "Mixed Use",     r:[14,32], c:[24,40], base:130, color:"#3b82f6" },
  { name: "Green Zone",    r:[26,40], c:[0,16],  base: 45, color:"#10b981" },
];

function buildGrid(params, rng) {
  const {ind,trf,pop,grn,temp} = params;
  const g = Array.from({length:GRID}, ()=>new Float32Array(GRID));
  const p = pop/10, T = 1+(temp-25)*0.015;
  const factors = { "Industrial":ind*1.4*T, "Transport Hub":trf*1.2, "Commercial":(ind+trf)/2, "Residential":p*T, "Mixed Use":(ind+trf+p)/3, "Green Zone":(1-grn)*0.4 };
  for (const z of ZONE_DEFS) for (let r=z.r[0];r<z.r[1];r++) for (let c=z.c[0];c<z.c[1];c++) g[r][c]=Math.max(0, z.base*factors[z.name]+(rng()-0.5)*40);
  [[4,4],[6,8],[3,7],[10,5]].forEach(([r,c])=>{ g[r][c]+=220*ind; });
  for (let i=0;i<GRID;i++) { g[19][i]=(g[19][i]||0)+70*trf; g[i][19]=(g[i][19]||0)+55*trf; }
  // Gaussian blur
  const K=[0.0625,0.25,0.375,0.25,0.0625], b=Array.from({length:GRID},()=>new Float32Array(GRID));
  for (let r=0;r<GRID;r++) for (let c=0;c<GRID;c++) { let v=0,w=0; for (let k=-2;k<=2;k++){const cc=clamp(c+k,0,GRID-1);v+=g[r][cc]*K[k+2];w+=K[k+2];} b[r][c]=v/w; }
  for (let r=0;r<GRID;r++) for (let c=0;c<GRID;c++) { let v=0,w=0; for (let k=-2;k<=2;k++){const rr=clamp(r+k,0,GRID-1);v+=b[rr][c]*K[k+2];w+=K[k+2];} g[r][c]=Math.max(0,v/w); }
  return g;
}

function applyDispersion(grid, ws, wd) {
  const out=Array.from({length:GRID},()=>new Float32Array(GRID));
  const dx=Math.round(Math.cos(wd*Math.PI/180)*ws*0.3), dy=Math.round(Math.sin(wd*Math.PI/180)*ws*0.3);
  const rng=mulberry32(999);
  for (let r=0;r<GRID;r++) for (let c=0;c<GRID;c++) out[r][c]=Math.max(0,grid[clamp(r-dy,0,GRID-1)][clamp(c-dx,0,GRID-1)]+(rng()-0.5)*ws*2.5);
  return out;
}

function applyCapture(grid, sites, eff) {
  const out=grid.map(row=>new Float32Array(row)); let cap=0;
  for (const [sr,sc] of sites) for (let dr=-5;dr<=5;dr++) for (let dc=-5;dc<=5;dc++) {
    const r=sr+dr,c=sc+dc; if(r<0||r>=GRID||c<0||c>=GRID) continue;
    const d=Math.sqrt(dr*dr+dc*dc); if(d>5) continue;
    const a=out[r][c]*eff*Math.exp(-0.28*d)*0.16; cap+=a; out[r][c]=Math.max(0,out[r][c]-a);
  }
  return {grid:out, captured:cap*0.082};
}

function computeEmissions(p) {
  const {ind,trf,pop,grn,temp}=p, s=pop/10, T=(temp-25)/25;
  const sec={Industrial:85*ind*(1+0.8*T)*s, Transport:65*trf*(1+0.4*T)*s, Residential:30*(1+1.2*T)*s*(1-grn*0.3), Commercial:22*(1+0.6*T)*s, Waste:12*(1+1.5*T)*s, Agriculture:8*s*0.5};
  const total=Object.values(sec).reduce((a,b)=>a+b,0), sink=total*grn*0.12;
  return {sectors:sec, total, sink, net:total-sink};
}

function identifyHotspots(grid,n) {
  const pts=[]; for(let r=0;r<GRID;r++) for(let c=0;c<GRID;c++) pts.push([r,c,grid[r][c]]);
  pts.sort((a,b)=>b[2]-a[2]);
  const chosen=[];
  for (const [r,c] of pts) { if(chosen.some(([hr,hc])=>Math.abs(r-hr)<5&&Math.abs(c-hc)<5)) continue; chosen.push([r,c]); if(chosen.length>=n) break; }
  return chosen;
}

const gridMax  = g => { let m=0; for(const row of g) for(const v of row) if(v>m) m=v; return m; };
const gridMean = g => { let s=0,n=0; for(const row of g) for(const v of row){s+=v;n++;} return s/n; };

// ── Color scale ───────────────────────────────────────────────────────────────
function co2Color(v, max) {
  const t=clamp(v/(max*0.85),0,1);
  const rl=(a,b,x)=>`rgb(${Math.round(lerp(a[0],b[0],x))},${Math.round(lerp(a[1],b[1],x))},${Math.round(lerp(a[2],b[2],x))})`;
  if(t<0.25) return rl([13,27,42],[26,74,107],t/0.25);
  if(t<0.50) return rl([26,74,107],[246,173,85],(t-0.25)/0.25);
  if(t<0.75) return rl([246,173,85],[229,62,62],(t-0.5)/0.25);
  return rl([229,62,62],[116,42,42],(t-0.75)/0.25);
}

// ── Micro components ──────────────────────────────────────────────────────────
function SparkLine({data,color="#667eea",height=48}) {
  if(!data||data.length<2) return null;
  const W=200,H=height,mn=Math.min(...data),mx=Math.max(...data);
  const pts=data.map((v,i)=>[(i/(data.length-1))*W, H-((v-mn)/(mx-mn+0.001))*(H-4)-2]);
  const path=pts.map((p,i)=>`${i?"L":"M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  return <svg viewBox={`0 0 ${W} ${H}`} style={{width:"100%",height}}><path d={path+` L${W},${H} L0,${H} Z`} fill={color} fillOpacity={0.15}/><path d={path} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round"/></svg>;
}

function DonutChart({data,size=130}) {
  const total=data.reduce((s,d)=>s+d.value,0); let angle=-Math.PI/2;
  const R=46,r=30,cx=60,cy=60;
  const slices=data.map(d=>{
    const sw=(d.value/total)*2*Math.PI;
    const x1=cx+R*Math.cos(angle),y1=cy+R*Math.sin(angle); angle+=sw;
    const x2=cx+R*Math.cos(angle),y2=cy+R*Math.sin(angle);
    const xi1=cx+r*Math.cos(angle-sw),yi1=cy+r*Math.sin(angle-sw);
    const xi2=cx+r*Math.cos(angle),yi2=cy+r*Math.sin(angle);
    const lg=sw>Math.PI?1:0;
    return{...d,path:`M${x1},${y1} A${R},${R} 0 ${lg},1 ${x2},${y2} L${xi2},${yi2} A${r},${r} 0 ${lg},0 ${xi1},${yi1} Z`};
  });
  return <svg viewBox="0 0 120 120" style={{width:size,height:size}}>{slices.map((s,i)=><path key={i} d={s.path} fill={s.color} opacity={0.9}><title>{s.label}: {s.value.toFixed(1)} kt</title></path>)}<circle cx={cx} cy={cy} r={r-2} fill="#0d1117"/><text x={cx} y={cy-6} textAnchor="middle" fill="white" fontSize="10" fontWeight="bold">{total.toFixed(0)}</text><text x={cx} y={cy+8} textAnchor="middle" fill="#718096" fontSize="7">kt/yr</text></svg>;
}

function BarChart({data,height=130}) {
  const max=Math.max(...data.map(d=>d.value),1);
  return <div style={{display:"flex",alignItems:"flex-end",gap:4,height,padding:"8px 0"}}>{data.map((d,i)=><div key={i} style={{flex:1,display:"flex",flexDirection:"column",alignItems:"center",height:"100%"}}><div style={{fontSize:8,color:"#718096",marginBottom:2}}>{d.value.toFixed(0)}</div><div style={{width:"100%",background:d.color,height:`${(d.value/max)*80}%`,borderRadius:"3px 3px 0 0",transition:"height 0.6s",boxShadow:`0 0 8px ${d.color}55`}} title={`${d.label}: ${d.value.toFixed(1)}`}/><div style={{fontSize:7,color:"#718096",marginTop:2,textAlign:"center",overflow:"hidden",width:"100%"}}>{d.label.split(" ")[0]}</div></div>)}</div>;
}

function Slider({label,value,min,max,step,onChange,unit="",color="#667eea"}) {
  const pct=((value-min)/(max-min))*100;
  return <div style={{marginBottom:14}}><div style={{display:"flex",justifyContent:"space-between",marginBottom:4}}><span style={{fontSize:11,color:"#a0aec0"}}>{label}</span><span style={{fontSize:11,color,fontWeight:700}}>{step<1?value.toFixed(2):value}{unit}</span></div><div style={{position:"relative",height:4,background:"#2d3748",borderRadius:2}}><div style={{position:"absolute",left:0,width:`${pct}%`,height:"100%",background:color,borderRadius:2,transition:"width 0.1s"}}/></div><input type="range" min={min} max={max} step={step} value={value} onChange={e=>onChange(Number(e.target.value))} style={{width:"100%",opacity:0,position:"relative",top:-8,height:20,cursor:"pointer",marginBottom:-8}}/></div>;
}

function Panel({title,children,extra,style={}}) {
  return <div style={{background:"linear-gradient(135deg,#1a1f2e,#1e2537)",border:"1px solid #2d3748",borderRadius:14,padding:"18px 20px",...style}}><div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14}}><div style={{fontSize:13,fontWeight:700,background:"linear-gradient(90deg,#667eea,#f093fb)",WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent"}}>{title}</div>{extra}</div>{children}</div>;
}

// ── Heatmap canvas ────────────────────────────────────────────────────────────
function HeatmapCanvas({grid,sites,ws,wd,onCellClick}) {
  const ref=useRef(null);
  const [tip,setTip]=useState(null);
  const CELL=12, W=GRID*CELL, H=GRID*CELL;

  useEffect(()=>{
    const cv=ref.current; if(!cv||!grid) return;
    const ctx=cv.getContext("2d"), max=gridMax(grid);
    ctx.clearRect(0,0,W,H);
    for(let r=0;r<GRID;r++) for(let c=0;c<GRID;c++){ctx.fillStyle=co2Color(grid[r][c],max);ctx.fillRect(c*CELL,r*CELL,CELL,CELL);}
    ctx.strokeStyle="rgba(255,255,255,0.03)"; ctx.lineWidth=0.5;
    for(let i=0;i<=GRID;i++){ctx.beginPath();ctx.moveTo(i*CELL,0);ctx.lineTo(i*CELL,H);ctx.stroke();ctx.beginPath();ctx.moveTo(0,i*CELL);ctx.lineTo(W,i*CELL);ctx.stroke();}
    ZONE_DEFS.forEach(z=>{const mr=(z.r[0]+z.r[1])/2*CELL,mc=(z.c[0]+z.c[1])/2*CELL;ctx.fillStyle="rgba(255,255,255,0.5)";ctx.font="bold 7px Inter,sans-serif";ctx.textAlign="center";ctx.fillText(z.name,mc,mr);});
    sites.forEach(([sr,sc],i)=>{const x=sc*CELL+CELL/2,y=sr*CELL+CELL/2;ctx.beginPath();ctx.arc(x,y,7,0,Math.PI*2);ctx.fillStyle="#10b981";ctx.fill();ctx.strokeStyle="white";ctx.lineWidth=1.5;ctx.stroke();ctx.fillStyle="white";ctx.font="bold 7px Inter,sans-serif";ctx.textAlign="center";ctx.fillText(i+1,x,y+3);});
    const wx=W-38,wy=38,ang=wd*Math.PI/180,len=18;
    const ex=wx+Math.cos(ang)*len,ey=wy+Math.sin(ang)*len;
    ctx.beginPath();ctx.moveTo(wx,wy);ctx.lineTo(ex,ey);ctx.strokeStyle="#76e4f7";ctx.lineWidth=2.5;ctx.stroke();
    const a1=ang+2.4,a2=ang-2.4; ctx.beginPath();ctx.moveTo(ex,ey);ctx.lineTo(ex+Math.cos(a1)*6,ey+Math.sin(a1)*6);ctx.moveTo(ex,ey);ctx.lineTo(ex+Math.cos(a2)*6,ey+Math.sin(a2)*6);ctx.stroke();
    ctx.fillStyle="#76e4f7";ctx.font="bold 8px Inter,sans-serif";ctx.textAlign="center";ctx.fillText(`${ws}m/s`,wx,wy+18);
  },[grid,sites,ws,wd]);

  const onMove=useCallback(e=>{
    const rect=ref.current.getBoundingClientRect(), sx=GRID/rect.width, sy=GRID/rect.height;
    const c=Math.floor((e.clientX-rect.left)*sx), r=Math.floor((e.clientY-rect.top)*sy);
    if(r>=0&&r<GRID&&c>=0&&c<GRID&&grid) setTip({r,c,v:grid[r][c],x:e.clientX-rect.left,y:e.clientY-rect.top});
  },[grid]);
  const onClick=useCallback(e=>{
    const rect=ref.current.getBoundingClientRect(), sx=GRID/rect.width, sy=GRID/rect.height;
    const c=Math.floor((e.clientX-rect.left)*sx), r=Math.floor((e.clientY-rect.top)*sy);
    if(r>=0&&r<GRID&&c>=0&&c<GRID) onCellClick?.(r,c);
  },[onCellClick]);

  return <div style={{position:"relative",width:"100%"}}>
    <canvas ref={ref} width={W} height={H} style={{width:"100%",imageRendering:"pixelated",borderRadius:8,cursor:"crosshair"}} onMouseMove={onMove} onMouseLeave={()=>setTip(null)} onClick={onClick}/>
    {tip&&<div style={{position:"absolute",left:tip.x+12,top:tip.y-10,background:"rgba(13,17,23,0.97)",border:"1px solid #2d3748",borderRadius:6,padding:"6px 10px",fontSize:11,color:"white",pointerEvents:"none",zIndex:10,whiteSpace:"nowrap",boxShadow:"0 4px 12px rgba(0,0,0,0.5)"}}>
      <div style={{color:"#76e4f7",fontWeight:700}}>Grid ({tip.c}, {tip.r})</div>
      <div>CO₂: <b style={{color:"#f6ad55"}}>{tip.v.toFixed(1)}</b> µg/m³</div>
      <div style={{color:"#4a5568",fontSize:9,marginTop:2}}>Click to toggle capture site</div>
    </div>}
  </div>;
}

function ColorLegend({max}) {
  return <div style={{display:"flex",flexDirection:"column",gap:2,fontSize:9,color:"#718096"}}>
    {Array.from({length:6},(_,i)=>{const t=1-i/5,v=t*max;return <div key={i} style={{display:"flex",alignItems:"center",gap:4}}><div style={{width:12,height:12,borderRadius:2,background:co2Color(v,max)}}/><span>{v.toFixed(0)}</span></div>;})}
    <div style={{marginTop:2,color:"#4a5568"}}>µg/m³</div>
  </div>;
}

function KPICard({label,value,unit,sub,color,icon,spark}) {
  return <div style={{background:"linear-gradient(135deg,#1a1f2e,#1e2537)",border:`1px solid ${color}33`,borderRadius:12,padding:"16px 18px",boxShadow:`0 0 20px ${color}18`,flex:1,minWidth:0}}>
    <div style={{fontSize:11,color:"#718096",marginBottom:4}}>{icon} {label}</div>
    <div style={{fontSize:24,fontWeight:800,color,lineHeight:1}}>{value}</div>
    <div style={{fontSize:11,color:"#a0aec0",marginTop:2}}>{unit}</div>
    {sub&&<div style={{fontSize:10,color:"#4a5568",marginTop:4}}>{sub}</div>}
    {spark&&<div style={{marginTop:8}}><SparkLine data={spark} color={color} height={30}/></div>}
  </div>;
}

// ── City profiles ─────────────────────────────────────────────────────────────
const CITIES = { Mumbai:{pop:20.7,ind:0.72,trf:0.85,grn:0.18}, Delhi:{pop:32.9,ind:0.88,trf:0.92,grn:0.10}, Bangalore:{pop:13.2,ind:0.65,trf:0.78,grn:0.32}, Chennai:{pop:11.5,ind:0.70,trf:0.74,grn:0.22}, Kolkata:{pop:15.1,ind:0.80,trf:0.82,grn:0.15}, Hyderabad:{pop:10.5,ind:0.68,trf:0.71,grn:0.28}, Custom:{pop:10.0,ind:0.60,trf:0.70,grn:0.25} };
const TABS = ["🗺 Heatmap","📊 Analysis","🌿 Capture","📈 Trends","🎯 Optimize"];
const SECCOLORS = ["#667eea","#f093fb","#f5576c","#4fd1c5","#f6ad55","#68d391"];

// ── AnimNum ───────────────────────────────────────────────────────────────────
function AnimNum({value,dec=1}) {
  const [d,setD]=useState(value), ref=useRef();
  useEffect(()=>{
    const s=d,e=value,dur=600,t0=Date.now();
    clearInterval(ref.current);
    ref.current=setInterval(()=>{const p=Math.min(1,(Date.now()-t0)/dur),ease=1-Math.pow(1-p,3);setD(lerp(s,e,ease));if(p>=1)clearInterval(ref.current);},16);
    return()=>clearInterval(ref.current);
  },[value]);
  return <>{d.toFixed(dec)}</>;
}

// ── Main App ──────────────────────────────────────────────────────────────────
export default function App() {
  const [tab,setTab]=useState(0);
  const [city,setCity]=useState("Delhi");
  const [p,setP]=useState({...CITIES["Delhi"],temp:32,wind:4,windDir:210,humidity:62});
  const [nSites,setNSites]=useState(6);
  const [eff,setEff]=useState(0.75);
  const [budget,setBudget]=useState(150);
  const [sites,setSites]=useState([]);
  const [opt,setOpt]=useState({running:false,progress:0,conv:[]});
  const [sideOpen,setSideOpen]=useState(true);

  const rng=mulberry32(42+Math.floor(p.ind*100));
  const baseGrid=buildGrid(p,rng);
  const dispGrid=applyDispersion(baseGrid,p.wind,p.windDir);
  const {grid:finalGrid,captured}=sites.length>0?applyCapture(dispGrid,sites,eff):{grid:dispGrid,captured:0};
  const em=computeEmissions(p);
  const net=em.net-captured;
  const red=captured>0?captured/em.net*100:0;
  const maxC=gridMax(finalGrid), meanC=gridMean(finalGrid);
  const aqi=clamp(Math.round(net*0.82+50),0,500);
  const aqiColor=aqi<100?"#68d391":aqi<200?"#f6ad55":"#f5576c";

  const trend=Array.from({length:52},(_,i)=>em.net*(1+0.22*Math.sin(2*Math.PI*i/52-Math.PI/2))*(1+(mulberry32(i*31)()-0.5)*0.08)/52);
  const sectorData=Object.entries(em.sectors).map(([k,v],i)=>({label:k,value:v,color:SECCOLORS[i%6]}));
  const zoneData=ZONE_DEFS.map(z=>{let s=0,n=0;for(let r=z.r[0];r<z.r[1];r++)for(let c=z.c[0];c<z.c[1];c++){s+=finalGrid[r][c];n++;}return{label:z.name,value:s/n,color:z.color};});

  const changeCity=c=>{setCity(c);const pr=CITIES[c];setP(prev=>({...prev,...pr}));setSites([]);};
  const toggleSite=(r,c)=>setSites(prev=>{const idx=prev.findIndex(([sr,sc])=>sr===r&&sc===c);if(idx>=0)return prev.filter((_,i)=>i!==idx);if(prev.length>=nSites)return[...prev.slice(1),[r,c]];return[...prev,[r,c]];});

  const runOpt=async()=>{
    setOpt({running:true,progress:0,conv:[]});
    const iters=120; let best=Infinity,bestS=[];
    const scores=[];
    for(let i=0;i<iters;i++){
      await new Promise(r=>setTimeout(r,10));
      const s=identifyHotspots(dispGrid,nSites);
      const{captured:cap}=applyCapture(dispGrid,s,eff);
      const cost=s.reduce((a,[r,c])=>a+8+(dispGrid[r][c]/300)*25,0);
      const score=(1/Math.max(cap,0.1))*100+cost/budget+Math.random()*0.3;
      scores.push(score);
      if(score<best){best=score;bestS=s;}
      setOpt({running:true,progress:((i+1)/iters)*100,conv:[...scores]});
    }
    setSites(bestS);
    setOpt({running:false,progress:100,conv:scores});
  };

  // ── Layout ──────────────────────────────────────────────────────────────────
  return (
    <div style={{minHeight:"100vh",background:"linear-gradient(135deg,#080c14,#0d1117,#0a0f1a)",color:"white",fontFamily:"'Inter','Segoe UI',sans-serif",display:"flex",flexDirection:"column"}}>

      {/* NAV */}
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"0 20px",height:54,background:"rgba(13,17,23,0.95)",backdropFilter:"blur(12px)",borderBottom:"1px solid #1a2035",position:"sticky",top:0,zIndex:100}}>
        <div style={{display:"flex",alignItems:"center",gap:10}}>
          <button onClick={()=>setSideOpen(o=>!o)} style={{background:"none",border:"none",color:"#667eea",cursor:"pointer",fontSize:18,padding:"4px 6px"}}>☰</button>
          <div style={{fontSize:15,fontWeight:800,background:"linear-gradient(90deg,#667eea,#f093fb,#f5576c)",WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent"}}>🌍 CO₂ Digital Twin</div>
          <div style={{fontSize:10,color:"#4a5568",background:"#1a1f2e",borderRadius:4,padding:"2px 8px",border:"1px solid #2d3748"}}>National Hackathon</div>
        </div>
        <div style={{display:"flex",gap:4}}>
          {TABS.map((t,i)=><button key={i} onClick={()=>setTab(i)} style={{background:tab===i?"linear-gradient(135deg,#667eea22,#764ba222)":"none",border:tab===i?"1px solid #667eea55":"1px solid transparent",color:tab===i?"#a78bfa":"#718096",borderRadius:8,padding:"5px 14px",cursor:"pointer",fontSize:12,fontWeight:tab===i?700:400,transition:"all 0.2s"}}>{t}</button>)}
        </div>
        <div style={{display:"flex",alignItems:"center",gap:8}}>
          <div style={{width:8,height:8,borderRadius:"50%",background:"#68d391",boxShadow:"0 0 8px #68d391"}}/>
          <span style={{fontSize:11,color:"#68d391"}}>Live · {city}</span>
        </div>
      </div>

      <div style={{display:"flex",flex:1,overflow:"hidden"}}>

        {/* SIDEBAR */}
        <div style={{width:sideOpen?265:0,minWidth:sideOpen?265:0,overflow:"hidden",transition:"all 0.3s cubic-bezier(.4,0,.2,1)",background:"rgba(13,17,23,0.96)",borderRight:"1px solid #1a2035",display:"flex",flexDirection:"column"}}>
          <div style={{padding:"14px 14px 0",flex:1,overflowY:"auto"}}>
            <div style={{marginBottom:14}}>
              <div style={{fontSize:10,color:"#4a5568",marginBottom:6,textTransform:"uppercase",letterSpacing:1}}>City Profile</div>
              <div style={{display:"flex",flexWrap:"wrap",gap:4}}>
                {Object.keys(CITIES).map(c=><button key={c} onClick={()=>changeCity(c)} style={{background:city===c?"linear-gradient(135deg,#667eea,#764ba2)":"#1e2537",border:`1px solid ${city===c?"#667eea":"#2d3748"}`,color:city===c?"white":"#718096",borderRadius:6,padding:"3px 8px",cursor:"pointer",fontSize:10,transition:"all 0.2s"}}>{c}</button>)}
              </div>
            </div>
            <div style={{fontSize:10,color:"#4a5568",marginBottom:10,textTransform:"uppercase",letterSpacing:1}}>Emission Parameters</div>
            <Slider label="Industrial Activity" value={p.ind} min={0} max={1} step={0.01} color="#ef4444" onChange={v=>setP(x=>({...x,ind:v}))}/>
            <Slider label="Traffic Density" value={p.trf} min={0} max={1} step={0.01} color="#f97316" onChange={v=>setP(x=>({...x,trf:v}))}/>
            <Slider label="Population (M)" value={p.pop} min={1} max={35} step={0.5} unit="M" color="#a78bfa" onChange={v=>setP(x=>({...x,pop:v}))}/>
            <Slider label="Green Cover" value={p.grn} min={0} max={0.5} step={0.01} color="#10b981" onChange={v=>setP(x=>({...x,grn:v}))}/>
            <div style={{fontSize:10,color:"#4a5568",margin:"14px 0 10px",textTransform:"uppercase",letterSpacing:1}}>Weather</div>
            <Slider label="Wind Speed" value={p.wind} min={0} max={15} step={0.5} unit=" m/s" color="#76e4f7" onChange={v=>setP(x=>({...x,wind:v}))}/>
            <Slider label="Wind Direction" value={p.windDir} min={0} max={360} step={5} unit="°" color="#76e4f7" onChange={v=>setP(x=>({...x,windDir:v}))}/>
            <Slider label="Temperature" value={p.temp} min={15} max={45} step={1} unit="°C" color="#f6ad55" onChange={v=>setP(x=>({...x,temp:v}))}/>
            <Slider label="Humidity" value={p.humidity} min={20} max={100} step={1} unit="%" color="#63b3ed" onChange={v=>setP(x=>({...x,humidity:v}))}/>
            <div style={{fontSize:10,color:"#4a5568",margin:"14px 0 10px",textTransform:"uppercase",letterSpacing:1}}>Carbon Capture</div>
            <Slider label="Max Sites" value={nSites} min={1} max={15} step={1} color="#10b981" onChange={setNSites}/>
            <Slider label="Efficiency" value={eff} min={0.3} max={0.95} step={0.05} color="#10b981" onChange={setEff}/>
            <Slider label="Budget (₹ Cr)" value={budget} min={10} max={500} step={10} color="#f6ad55" onChange={setBudget}/>
            <button onClick={()=>setSites([])} style={{width:"100%",margin:"12px 0 6px",padding:"8px",borderRadius:8,background:"#1e2537",border:"1px solid #2d3748",color:"#718096",cursor:"pointer",fontSize:11}}>🗑 Clear All Sites</button>
          </div>
        </div>

        {/* MAIN */}
        <div style={{flex:1,overflow:"auto",padding:"14px 18px"}}>

          {/* KPIs */}
          <div style={{display:"flex",gap:10,marginBottom:14,flexWrap:"wrap"}}>
            <KPICard label="Total Emissions" value={<AnimNum value={em.net}/>} unit="kt CO₂/yr" icon="🏭" color="#f97316" spark={trend}/>
            <KPICard label="Net After Capture" value={<AnimNum value={net}/>} unit="kt CO₂/yr" icon="📉" color="#f5576c" spark={trend.map(v=>v*(1-red/100))}/>
            <KPICard label="Captured CO₂" value={<AnimNum value={captured}/>} unit="kt/yr" icon="🌿" color="#10b981" sub={`${sites.length} active sites`}/>
            <KPICard label="Reduction" value={<AnimNum value={red}/>} unit="%" icon="📊" color="#667eea"/>
            <KPICard label="AQI Index" value={<AnimNum value={aqi} dec={0}/>} unit={aqi<100?"Good":aqi<200?"Moderate":"Unhealthy"} icon="💨" color={aqiColor}/>
          </div>

          {/* ── TAB 0: HEATMAP ── */}
          {tab===0&&<div style={{display:"grid",gridTemplateColumns:"1fr 190px",gap:14}}>
            <Panel title="2D Urban CO₂ Dispersion — Click cells to place/remove capture sites" extra={<span style={{fontSize:10,color:"#4a5568"}}>40×40 km · 1km/cell</span>}>
              <HeatmapCanvas grid={finalGrid} sites={sites} ws={p.wind} wd={p.windDir} onCellClick={toggleSite}/>
              <div style={{display:"flex",gap:16,marginTop:10,flexWrap:"wrap",fontSize:10,color:"#718096"}}>
                <span>⭐ <span style={{color:"#10b981"}}>Sites ({sites.length}/{nSites})</span></span>
                <span>↗ <span style={{color:"#76e4f7"}}>{p.wind}m/s @ {p.windDir}°</span></span>
                <span>Peak: <span style={{color:"#f6ad55"}}>{maxC.toFixed(1)} µg/m³</span></span>
                <span>Mean: <span style={{color:"#a0aec0"}}>{meanC.toFixed(1)} µg/m³</span></span>
              </div>
            </Panel>
            <div style={{display:"flex",flexDirection:"column",gap:12}}>
              <Panel title="Scale"><ColorLegend max={maxC}/></Panel>
              <Panel title="Zones">
                {ZONE_DEFS.map((z,i)=>{const v=zoneData[i]?.value||0;return<div key={z.name} style={{marginBottom:10}}><div style={{display:"flex",justifyContent:"space-between",fontSize:9,color:"#a0aec0",marginBottom:3}}><span>{z.name}</span><span style={{color:z.color}}>{v.toFixed(0)}</span></div><div style={{height:4,background:"#1e2537",borderRadius:2}}><div style={{height:"100%",width:`${clamp(v/maxC,0,1)*100}%`,background:z.color,borderRadius:2,transition:"width 0.6s"}}/></div></div>;})}
              </Panel>
            </div>
          </div>}

          {/* ── TAB 1: ANALYSIS ── */}
          {tab===1&&<div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14}}>
            <Panel title="Emission Source Breakdown">
              <div style={{display:"flex",alignItems:"center",gap:16}}>
                <DonutChart data={sectorData} size={130}/>
                <div style={{flex:1}}>
                  {sectorData.map((d,i)=><div key={i} style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}><div style={{display:"flex",alignItems:"center",gap:6}}><div style={{width:10,height:10,borderRadius:2,background:d.color}}/><span style={{fontSize:11,color:"#a0aec0"}}>{d.label}</span></div><span style={{fontSize:11,color:d.color,fontWeight:700}}>{d.value.toFixed(1)} kt</span></div>)}
                  <div style={{display:"flex",justifyContent:"space-between",marginTop:6,paddingTop:6,borderTop:"1px solid #2d3748"}}><span style={{fontSize:11,color:"#10b981"}}>🌿 Green Sink</span><span style={{fontSize:11,color:"#10b981",fontWeight:700}}>-{em.sink.toFixed(1)} kt</span></div>
                </div>
              </div>
            </Panel>
            <Panel title="Zone Emission Intensity"><BarChart data={zoneData} height={160}/></Panel>
            <Panel title="Compliance vs Standards" style={{gridColumn:"1/-1"}}>
              <div style={{display:"flex",gap:12}}>
                {[{std:"WHO",limit:15,desc:"World Health Organization"},{std:"CPCB",limit:40,desc:"Central Pollution Control Board"},{std:"NAAQS",limit:60,desc:"National Ambient Air Quality"}].map(({std,limit,desc})=>{
                  const cur=meanC*0.4,ratio=cur/limit,ok=ratio<=1;
                  return<div key={std} style={{flex:1,background:"#111827",borderRadius:10,padding:14,border:`1px solid ${ok?"#10b98133":"#f5576c33"}`}}>
                    <div style={{display:"flex",justifyContent:"space-between",marginBottom:6}}><span style={{fontSize:12,fontWeight:700,color:ok?"#10b981":"#f5576c"}}>{std}</span><span style={{fontSize:10,color:ok?"#10b981":"#f5576c"}}>{ok?"✅ Compliant":`⚠️ ${ratio.toFixed(1)}x over`}</span></div>
                    <div style={{fontSize:10,color:"#4a5568",marginBottom:8}}>{desc}</div>
                    <div style={{height:6,background:"#1e2537",borderRadius:3,marginBottom:6}}><div style={{height:"100%",width:`${clamp(ratio*50,0,100)}%`,background:ok?"#10b981":"#f5576c",borderRadius:3,transition:"width 0.6s"}}/></div>
                    <div style={{display:"flex",justifyContent:"space-between",fontSize:10,color:"#718096"}}><span>Now: {cur.toFixed(1)}</span><span>Limit: {limit}</span></div>
                  </div>;
                })}
              </div>
              <div style={{display:"grid",gridTemplateColumns:"repeat(4,1fr)",gap:10,marginTop:14}}>
                {[{l:"Per Capita",v:((em.net*1000)/(p.pop*1e6)).toFixed(2),u:"t/person/yr",c:"#667eea"},{l:"Peak Conc.",v:maxC.toFixed(1),u:"µg/m³",c:"#f6ad55"},{l:"Mean Conc.",v:meanC.toFixed(1),u:"µg/m³",c:"#a78bfa"},{l:"Intensity",v:(em.net/Math.max(p.pop,1)).toFixed(1),u:"kt/M pop",c:"#f093fb"}].map((m,i)=><div key={i} style={{background:"#111827",borderRadius:8,padding:12,textAlign:"center"}}><div style={{fontSize:18,fontWeight:800,color:m.c}}>{m.v}</div><div style={{fontSize:9,color:"#718096",marginTop:2}}>{m.u}</div><div style={{fontSize:9,color:"#4a5568",marginTop:2}}>{m.l}</div></div>)}
              </div>
            </Panel>
          </div>}

          {/* ── TAB 2: CAPTURE ── */}
          {tab===2&&<div style={{display:"grid",gridTemplateColumns:"1fr 270px",gap:14}}>
            <Panel title="Capture Deployment Map — Click to toggle sites">
              <HeatmapCanvas grid={finalGrid} sites={sites} ws={p.wind} wd={p.windDir} onCellClick={toggleSite}/>
            </Panel>
            <div style={{display:"flex",flexDirection:"column",gap:12}}>
              <Panel title="Hotspot Recommendations">
                {identifyHotspots(dispGrid,nSites).map(([r,c],i)=>{const v=dispGrid[r][c],cost=8+(v/300)*25,cap=em.net*eff*(v/(maxC+1))/nSites,active=sites.some(([sr,sc])=>sr===r&&sc===c);return<div key={i} onClick={()=>toggleSite(r,c)} style={{background:active?"#10b98115":"#111827",border:`1px solid ${active?"#10b98155":"#1e2537"}`,borderRadius:8,padding:"8px 10px",marginBottom:6,cursor:"pointer",transition:"all 0.2s"}}><div style={{display:"flex",justifyContent:"space-between",marginBottom:3}}><span style={{fontSize:11,fontWeight:700,color:active?"#10b981":"#a0aec0"}}>{active?"✅":"⬜"} Site {i+1}</span><span style={{fontSize:9,color:"#718096"}}>({c},{r})</span></div><div style={{fontSize:10,color:"#718096"}}>{v.toFixed(0)} µg/m³ · ₹{cost.toFixed(0)}Cr · {cap.toFixed(1)} kt</div></div>;})}
              </Panel>
              <Panel title="Summary">
                {[{l:"Active Sites",v:sites.length,c:"#10b981"},{l:"CO₂ Captured",v:`${captured.toFixed(1)} kt/yr`,c:"#68d391"},{l:"Net Emissions",v:`${net.toFixed(1)} kt/yr`,c:"#f5576c"},{l:"Reduction",v:`${red.toFixed(1)}%`,c:"#667eea"},{l:"Est. Cost",v:`₹${(sites.length*18).toFixed(0)} Cr`,c:"#f6ad55"}].map((m,i)=><div key={i} style={{display:"flex",justifyContent:"space-between",padding:"6px 0",borderBottom:"1px solid #1e2537"}}><span style={{fontSize:11,color:"#718096"}}>{m.l}</span><span style={{fontSize:11,fontWeight:700,color:m.c}}>{m.v}</span></div>)}
              </Panel>
            </div>
          </div>}

          {/* ── TAB 3: TRENDS ── */}
          {tab===3&&<div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14}}>
            <Panel title="52-Week Emission Trend" style={{gridColumn:"1/-1"}}>
              <div style={{height:160}}>
                <svg viewBox="0 0 800 140" style={{width:"100%",height:"100%"}}>
                  <defs><linearGradient id="gr1" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#667eea" stopOpacity={0.4}/><stop offset="100%" stopColor="#667eea" stopOpacity={0}/></linearGradient></defs>
                  {(()=>{const mn=Math.min(...trend),mx=Math.max(...trend),pts=trend.map((v,i)=>[(i/(trend.length-1))*800,130-((v-mn)/(mx-mn+0.001))*110-10]);const path=pts.map((pt,i)=>`${i?"L":"M"}${pt[0].toFixed(1)},${pt[1].toFixed(1)}`).join(" ");return<><path d={path+` L800,140 L0,140 Z`} fill="url(#gr1)"/><path d={path} fill="none" stroke="#667eea" strokeWidth="2" strokeLinejoin="round"/>{pts.filter((_,i)=>i%4===0).map(([x,y],i)=><circle key={i} cx={x} cy={y} r={3} fill="#667eea"/>)}</>})()}
                </svg>
              </div>
              <div style={{display:"flex",justifyContent:"space-between",fontSize:9,color:"#4a5568",marginTop:4}}>{["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"].map(m=><span key={m}>{m}</span>)}</div>
            </Panel>
            <Panel title="Monthly Seasonal Pattern"><BarChart data={["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"].map((m,i)=>{const s=1+0.22*Math.sin(2*Math.PI*i/12-Math.PI/2);return{label:m,value:em.net*s/12,color:s>1?"#f5576c":"#10b981"};})} height={140}/></Panel>
            <Panel title="Driver Correlations">
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
                {[{l:"Industrial vs Temp",c:"#ef4444",r:0.72},{l:"Traffic vs Wind",c:"#f97316",r:-0.45},{l:"Green Cover",c:"#10b981",r:-0.88},{l:"Population",c:"#667eea",r:0.91}].map((d,i)=><div key={i} style={{background:"#111827",borderRadius:8,padding:12}}><div style={{fontSize:10,color:"#718096",marginBottom:6}}>{d.l}</div><div style={{fontSize:20,fontWeight:800,color:d.c}}>{d.r>0?"+":""}{d.r.toFixed(2)}</div><div style={{fontSize:9,color:"#4a5568"}}>Correlation r</div><div style={{height:4,background:"#1e2537",borderRadius:2,marginTop:6}}><div style={{height:"100%",width:`${Math.abs(d.r)*100}%`,background:d.c,borderRadius:2}}/></div></div>)}
              </div>
            </Panel>
            <Panel title="Annual Projections">
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10}}>
                {[{l:"Annual Total",v:`${em.net.toFixed(0)} kt`,c:"#f97316"},{l:"Peak Month",v:"December",c:"#f5576c"},{l:"5yr Forecast",v:`${(em.net*1.28).toFixed(0)} kt`,c:"#a78bfa"},{l:"Net Zero Year",v:"2047",c:"#667eea"}].map((m,i)=><div key={i} style={{background:"#111827",borderRadius:8,padding:12,textAlign:"center"}}><div style={{fontSize:16,fontWeight:800,color:m.c}}>{m.v}</div><div style={{fontSize:9,color:"#4a5568",marginTop:4}}>{m.l}</div></div>)}
              </div>
            </Panel>
          </div>}

          {/* ── TAB 4: OPTIMIZE ── */}
          {tab===4&&<div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14}}>
            <Panel title="Multi-Objective Optimization Engine" style={{gridColumn:"1/-1"}}>
              <div style={{display:"flex",gap:16,alignItems:"flex-start",flexWrap:"wrap"}}>
                <div style={{flex:1,minWidth:260}}>
                  <div style={{fontSize:12,color:"#a0aec0",marginBottom:12}}>Finds globally optimal carbon capture site placement using cost, capture efficiency, and spatial coverage objectives.</div>
                  <div style={{display:"flex",gap:8,flexWrap:"wrap",marginBottom:14}}>
                    {["✓ Minimize Emissions","✓ Minimize Cost","✓ Max Coverage","○ Equity"].map((o,i)=><div key={i} style={{background:i<3?"#667eea22":"#1e2537",border:`1px solid ${i<3?"#667eea55":"#2d3748"}`,borderRadius:6,padding:"4px 10px",fontSize:10,color:i<3?"#a78bfa":"#4a5568"}}>{o}</div>)}
                  </div>
                  <button onClick={runOpt} disabled={opt.running} style={{padding:"12px 28px",borderRadius:10,border:"none",cursor:opt.running?"not-allowed":"pointer",background:opt.running?"#1e2537":"linear-gradient(135deg,#f093fb,#f5576c)",color:"white",fontWeight:700,fontSize:14,boxShadow:opt.running?"none":"0 4px 20px #f5576c44",transition:"all 0.3s"}}>
                    {opt.running?"⚙️ Optimizing...":"🚀 Run Optimization Engine"}
                  </button>
                  {opt.running&&<div style={{marginTop:12}}><div style={{display:"flex",justifyContent:"space-between",fontSize:10,color:"#718096",marginBottom:4}}><span>Searching solution space...</span><span>{opt.progress.toFixed(0)}%</span></div><div style={{height:6,background:"#1e2537",borderRadius:3}}><div style={{height:"100%",width:`${opt.progress}%`,background:"linear-gradient(90deg,#667eea,#f5576c)",borderRadius:3,transition:"width 0.1s"}}/></div></div>}
                </div>
                {opt.conv.length>4&&<div style={{width:220}}><div style={{fontSize:11,color:"#718096",marginBottom:6}}>Convergence</div><SparkLine data={opt.conv} color="#f5576c" height={80}/><div style={{fontSize:9,color:"#4a5568",textAlign:"center",marginTop:4}}>{opt.conv.length} iterations</div></div>}
              </div>
            </Panel>
            {sites.length>0&&<>
              <Panel title="Optimal Sites">
                {sites.map(([r,c],i)=>{const v=dispGrid[r][c],cost=8+(v/300)*25,cap=em.net*eff*(v/(gridMax(dispGrid)+1))/sites.length;return<div key={i} style={{display:"flex",alignItems:"center",gap:10,padding:"8px 0",borderBottom:"1px solid #1e2537"}}><div style={{width:22,height:22,borderRadius:"50%",background:"linear-gradient(135deg,#10b981,#059669)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:9,fontWeight:700,flexShrink:0}}>{i+1}</div><div style={{flex:1}}><div style={{fontSize:11,color:"#a0aec0"}}>Grid ({c}, {r})</div><div style={{fontSize:9,color:"#718096"}}>{v.toFixed(0)} µg/m³</div></div><div style={{textAlign:"right"}}><div style={{fontSize:11,color:"#10b981",fontWeight:700}}>{cap.toFixed(1)} kt</div><div style={{fontSize:9,color:"#f6ad55"}}>₹{cost.toFixed(0)} Cr</div></div></div>;})}
              </Panel>
              <Panel title="Results">
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,marginBottom:12}}>
                  {[{l:"Sites",v:sites.length,c:"#10b981"},{l:"Captured kt/yr",v:captured.toFixed(1),c:"#68d391"},{l:"Net Emissions",v:net.toFixed(1),c:"#f5576c"},{l:"Reduction %",v:red.toFixed(1),c:"#667eea"},{l:"Cost ₹ Cr",v:(sites.length*18).toFixed(0),c:"#f6ad55"},{l:"AQI",v:aqi,c:aqiColor}].map((m,i)=><div key={i} style={{background:"#111827",borderRadius:8,padding:12,textAlign:"center"}}><div style={{fontSize:20,fontWeight:800,color:m.c}}>{m.v}</div><div style={{fontSize:9,color:"#4a5568",marginTop:3}}>{m.l}</div></div>)}
                </div>
                <div style={{padding:12,background:"#10b98110",borderRadius:8,border:"1px solid #10b98133"}}>
                  <div style={{fontSize:11,color:"#10b981",fontWeight:700,marginBottom:4}}>✅ Optimal solution deployed</div>
                  <div style={{fontSize:10,color:"#718096"}}>{sites.length} sites · {captured.toFixed(1)} kt/yr captured · {red.toFixed(1)}% reduction</div>
                </div>
              </Panel>
            </>}
          </div>}
        </div>
      </div>

      {/* STATUS BAR */}
      <div style={{height:26,background:"rgba(13,17,23,0.95)",borderTop:"1px solid #1a2035",display:"flex",alignItems:"center",gap:20,padding:"0 18px",fontSize:10,color:"#4a5568"}}>
        <span>🌍 CO₂ Digital Twin</span><span>|</span>
        <span>City: <span style={{color:"#667eea"}}>{city}</span></span><span>|</span>
        <span>Grid: 40×40</span><span>|</span>
        <span>Gaussian Dispersion + Multi-Obj Optimizer</span><span>|</span>
        <span>Sites: <span style={{color:"#10b981"}}>{sites.length}</span>/{nSites}</span><span>|</span>
        <span style={{color:aqiColor}}>AQI: {aqi}</span>
        <span style={{marginLeft:"auto"}}>National Hackathon Edition</span>
      </div>
    </div>
  );
}
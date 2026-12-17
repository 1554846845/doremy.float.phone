"use client";
import { pencilPrompt, pencilKey, pencilUrl, paint, boardImage } from "@/lib/pencil";
import { uuid } from "@/lib/uuid";
import { useEffect, useRef, useState } from "react";
import { smoothStrokePath, type StrokePoint } from "@/lib/smooth-stroke";
import { loadCharacters } from "@/lib/character-storage";
import { kvGet, kvSet, registerKvMigration } from "@/lib/kv-db";
import { addChatContact, loadChatContacts, createOrGetSession, loadChatMessages, pushChatMessage } from "@/lib/chat-storage";
import { generateChatCompletion, flattenCompletionResult } from "@/lib/chat-engine";
import { normalizeDuetDrawing, parseDuetDrawingResponse, type DrawingStroke as Stroke, type DuetDrawing as Drawing } from "@/lib/duet-drawing";
import { downloadFile } from "@/lib/download-utils";
import { storeMediaBlob } from "@/lib/media-cache-storage";
import { loadPhotoWallState, savePhotoWallState } from "@/lib/photo-wall-storage";

const KEY = "ai_phone_duet_drawing_v1";
registerKvMigration(KEY);
const colors = ["#eadfff", "#bb9af7", "#f19bae", "#efc879", "#87c9b7", "#82b5ef", "#48415d", "#ffffff"];
export function DuetDrawingApp({ onBack, onNotice, initialRef, initialCharacter }: { initialRef?: string; initialCharacter?: string; onBack: () => void; onNotice?: (text: string) => void }) {
  const [drawing, setDrawing] = useState<Drawing>({ strokes: [], paper: false });
  const [ready, setReady] = useState(false);
  const [undo, setUndo] = useState<Drawing[]>([]), [redo, setRedo] = useState<Drawing[]>([]);
  const [brush, setBrush] = useState<Stroke["brush"]>("pen"), [color, setColor] = useState(colors[1]), [width, setWidth] = useState(4);
  const [draft, setDraft] = useState<Stroke | null>(null);
  const draftRef = useRef<Stroke | null>(null);
  const [characters] = useState(loadCharacters);
  const [characterId, setCharacterId] = useState(initialCharacter || characters[0]?.id || "");
  const [prompt, setPrompt] = useState("和我一起画一片星空吧");
  const [busy, setBusy] = useState(false);
  const [url,setUrl]=useState(()=>typeof window==="undefined"?"":pencilUrl());
  const [style,setStyle]=useState("crayon");
  const [notice,tell]=useState("");
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    let live=true;
    let old:Drawing={strokes:[],paper:false};
    try { old=normalizeDuetDrawing(JSON.parse(kvGet(KEY)||"null")); } catch { tell("无法读取上次画作");return }
    setDrawing(old);
    if(!initialRef) setReady(true);
    else boardImage(initialRef).then(base=>{
      if(!live) return;
      setUndo([old]);
      setDrawing({base,paper:true,strokes:[]});
      tell("已铺入底图 · 撤销可还原上一张画布");
    }).catch(()=>{if(live) tell("无法读取图片，已保留原画")}).finally(()=>{if(live)setReady(true)});
    return ()=>{live=false};
  }, [initialRef]);
  useEffect(() => { if (ready) kvSet(KEY, JSON.stringify(drawing)); }, [drawing, ready]);
  const commit = (next: Drawing) => { setUndo(rows => [...rows.slice(-39), drawing]); setRedo([]); setDrawing(next); };
  const point = (e: React.PointerEvent<SVGSVGElement>): StrokePoint => { const r = e.currentTarget.getBoundingClientRect(); return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) }; };
  const finish = () => { const stroke = draftRef.current; if (stroke) commit({ ...drawing, strokes: [...drawing.strokes, stroke] }); draftRef.current = null; setDraft(null); };
  const imageBlob = async () => {
    if (!svg.current) throw new Error("画板尚未准备好。");
    const copy = svg.current.cloneNode(true) as SVGSVGElement;
    copy.setAttribute("width", "1200"); copy.setAttribute("height", "900");
    const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(copy)], { type: "image/svg+xml" }));
    try { const img = new Image(); img.src = url; await img.decode(); const canvas = document.createElement("canvas"); canvas.width = 1200; canvas.height = 900; const ctx = canvas.getContext("2d"); if (!ctx) throw new Error("画布不可用。"); ctx.drawImage(img, 0, 0, 1200, 900); return await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error("图片导出失败")), "image/png")); } finally { URL.revokeObjectURL(url); }
  };
  const perform = async (action: () => Promise<void>) => { if (busy || !ready) return; tell(""); setBusy(true); try { await action(); } catch (e) { tell(e instanceof Error ? e.message : "操作失败，请重试。"); } finally { setBusy(false); } };
  const sessionFor = () => { if (!characterId) throw new Error("请先选择共绘角色。"); const contact = loadChatContacts().find(c => c.characterId === characterId) || addChatContact(characterId); if (!contact) throw new Error("角色联系人不可用。"); return createOrGetSession(contact.id); };
  async function continuePainting() {
    const session=sessionFor();
    const base=await imageBlob();
    const ref=await storeMediaBlob(base,"image/png","image");
    const instruction="请在这幅画上续画："+prompt+"。只添加新内容，不要背景。画风 "+style+"。最近笔迹坐标(归一化)："+JSON.stringify(drawing.strokes.slice(-12).map(s=>s.points.filter((_,i)=>i%Math.ceil(s.points.length/10)===0)))+"。"+pencilPrompt+"只返回指定风格的pencil代码。";
    pushChatMessage({sessionId:session.id,role:"user",content:"请续画："+prompt,mediaType:"image",mediaUrl:ref,mediaData:{label:prompt}});
    const history=loadChatMessages(session.id).slice(-8);
    const response=await generateChatCompletion(session,[...history,{id:uuid(),sessionId:session.id,role:"user",content:instruction,status:"sent",createdAt:new Date().toISOString()}],{appId:"photo_wall",appTags:["photo_wall","doodle"],toolsAllowed:false});
    const raw=flattenCompletionResult(response);
    const spec=JSON.parse((raw.match(/<pencil>([\s\S]*?)<\/pencil>/i)?.[1]||raw).trim().replace(/^\x60{3}(?:json)?\s*|\x60{3}$/gi,""));
    const result=await paint(JSON.stringify({style,ops:spec.ops}),base);
    pushChatMessage({sessionId:session.id,role:"assistant",...result});
    commit({base:await boardImage(result.mediaUrl),paper:true,strokes:[]});
    tell("续画已发进私聊 · 可撤销本次合成");
  }
  return <section className="diary-app duet-app">
    <header className="diary-app-header"><button onClick={onBack} aria-label="返回">‹</button><div><h1>双人涂鸦</h1><p>把两个人的心情，画在一起</p></div></header>
    <main className="duet-main">
      {notice && <p role="status">{notice}</p>}
      <div className="duet-toolbar" role="toolbar" aria-label="绘画工具">{([['pen','钢笔'],['crayon','蜡笔'],['wash','淡彩'],['eraser','橡皮擦']] as const).map(([id,label]) => <button key={id} aria-pressed={brush === id} onClick={() => setBrush(id)}>{label}</button>)}<label>粗细 <input type="range" min={1} max={24} value={width} onChange={e => setWidth(Number(e.target.value))} /></label></div>
      <div className="duet-toolbar">{colors.map(c => <button key={c} aria-label={`颜色 ${c}`} aria-pressed={color === c} style={{ background: c, width: 28, height: 28, borderRadius: '50%' }} onClick={() => setColor(c)} />)}<input aria-label="自定义颜色" type="color" value={color} onChange={e => setColor(e.target.value)} /></div>
      <svg ref={svg} className="duet-canvas" viewBox="0 0 800 600" aria-label="双人绘画画布" onPointerDown={e => { if (busy || !ready || draftRef.current || !e.isPrimary) return; e.currentTarget.setPointerCapture(e.pointerId); const stroke: Stroke = { id: uuid(), points: [point(e)], brush, color, width, author: "我" }; draftRef.current = stroke; setDraft(stroke); }} onPointerMove={e => { if (!draftRef.current) return; const stroke = { ...draftRef.current, points: [...draftRef.current.points, point(e)].slice(-12000) }; draftRef.current = stroke; setDraft(stroke); }} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={() => { if (draftRef.current) finish(); }}>
        <defs><pattern id="duet-paper" width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="1" cy="3" r="0.6" fill="#8b7451" opacity="0.13" /></pattern><pattern id="duet-stars" width="137" height="109" patternUnits="userSpaceOnUse"><circle cx="17" cy="22" r="1" fill="#d2c2ff" opacity="0.4"/><circle cx="83" cy="73" r="0.6" fill="white" opacity="0.25"/></pattern><filter id="duet-crayon"><feTurbulence type="fractalNoise" baseFrequency="0.65" numOctaves="3" seed="8" result="noise"/><feComposite in="SourceGraphic" in2="noise" operator="in"/></filter></defs>
        <rect width="800" height="600" fill={drawing.paper ? "#f4ebd9" : "#151629"}/><rect width="800" height="600" fill={drawing.paper ? "url(#duet-paper)" : "url(#duet-stars)"}/>
        {drawing.base && <image href={drawing.base} width="800" height="600" preserveAspectRatio="xMidYMid meet"/>}
        {(() => { const strokes = [...drawing.strokes, ...(draft ? [draft] : [])]; const paint = (s: Stroke) => <path key={s.id} d={smoothStrokePath(s.points, 800, 600)} fill="none" stroke={s.color} strokeWidth={s.width} strokeLinecap="round" strokeLinejoin="round" opacity={s.brush === 'wash' ? 0.25 : s.brush === 'crayon' ? 0.8 : 1} filter={s.brush === 'crayon' ? 'url(#duet-crayon)' : undefined}/>; return strokes.map((s, i) => s.brush === 'eraser' ? null : <g key={s.id} mask={`url(#erase-${s.id})`}><defs><mask id={`erase-${s.id}`} maskUnits="userSpaceOnUse" x="0" y="0" width="800" height="600"><rect width="800" height="600" fill="white"/>{strokes.slice(i + 1).filter(e => e.brush === 'eraser').map(e => <path key={e.id} d={smoothStrokePath(e.points,800,600)} stroke="black" strokeWidth={e.width * 3} fill="none" strokeLinecap="round"/>)}</mask></defs>{paint(s)}</g>); })()}
      </svg>
      <div className="duet-toolbar"><button disabled={!undo.length || busy} onClick={() => { setRedo(r => [...r, drawing]); setDrawing(undo[undo.length - 1]); setUndo(r => r.slice(0,-1)); }}>撤销</button><button disabled={!redo.length || busy} onClick={() => { setUndo(r => [...r,drawing]); setDrawing(redo[redo.length - 1]); setRedo(r => r.slice(0,-1)); }}>重做</button><button disabled={busy} onClick={() => commit({ paper:drawing.paper, strokes: [] })}>清空</button><button disabled={busy} onClick={() => commit({ ...drawing, paper: !drawing.paper })}>{drawing.paper ? "切换深色微光" : "切换米色纸张"}</button></div>
      <select aria-label="共绘角色" value={characterId} onChange={e => setCharacterId(e.target.value)}>{characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      <input aria-label="共绘邀请" value={prompt} maxLength={500} onChange={e => setPrompt(e.target.value)} />
      <div className="duet-toolbar"><button disabled={busy || !characterId} onClick={() => void perform(async () => { const artist = characters.find(c => c.id === characterId)!; const session = sessionFor(); const instruction = `你是${artist.name}，请与用户共绘。${prompt}。返回JSON：{"elements":[{"kind":"stroke","color":"#bb9af7","width":3,"brush":"pen","points":[{"x":0.2,"y":0.3},{"x":0.3,"y":0.2},{"x":0.4,"y":0.3}]}],"summary":"画作说明"}。坐标0到1，每笔至少3点，最多8笔，每笔最多64点。brush可选pen钢笔、crayon蜡笔、wash淡彩，width为1到24。用多点平滑曲线画心形、星月、花朵等简单图案，只用stroke。当前画作笔迹：${JSON.stringify(drawing.strokes.slice(-25).map(s => ({ ...s, points: s.points.filter((_,i) => i % Math.max(1,Math.floor(s.points.length/18)) === 0).slice(0,18) })))}`; const response = await generateChatCompletion(session, [...loadChatMessages(session.id).slice(-8), { id: uuid(), sessionId: session.id, role: "user", content: instruction, status: "sent", createdAt: new Date().toISOString() }], { appId: "photo_wall", appTags: ["photo_wall","doodle"], toolsAllowed: false }); const parsed = parseDuetDrawingResponse(flattenCompletionResult(response), artist.name); const strokes = parsed.strokes; commit({ ...drawing, strokes: [...drawing.strokes, ...strokes] }); onNotice?.(parsed.summary || "TA已画好，轮到你啦。"); })}>{busy ? "处理中…" : "邀请TA共绘"}</button>
      <button disabled={busy} onClick={() => void perform(async () => { await downloadFile(await imageBlob(), `双人涂鸦-${Date.now()}.png`, { destination: "image" }); })}>保存图片</button>
      <button disabled={busy || !characterId} onClick={() => void perform(async () => { const session = sessionFor(); const ref = await storeMediaBlob(await imageBlob(), "image/png", "image"); pushChatMessage({ sessionId: session.id, role: "user", content: "我们的双人涂鸦", mediaType: "image", mediaUrl: ref }); onNotice?.("画作已发送到私聊。"); })}>发进私聊</button>
      <button disabled={busy} onClick={() => void perform(async () => { const ref = await storeMediaBlob(await imageBlob(), "image/png", "image"); const state = loadPhotoWallState(); savePhotoWallState({ ...state, photos: [{ id: uuid(), mediaRef: ref, createdAt: new Date().toISOString(), ownerType: "user", ownerName: "我", kind: "moment", title: "双人涂鸦", caption: `和${characters.find(c => c.id === characterId)?.name || "你"}一起画的心情`, backNote: "", tags: ["双人涂鸦"], annotations: [], shareWithCharacters: true, source: "upload" }, ...state.photos] }); onNotice?.("画作已同步到照片墙。"); })}>同步照片墙</button></div>
      <div className="duet-toolbar">
        {["crayon","penwash"].map((s,i)=><button key={s} aria-pressed={style===s} onClick={()=>setStyle(s)}>{i?"钢笔淡彩":"蜡笔画"}</button>)}
        <button disabled={!ready||busy||!characterId} onClick={()=>void perform(continuePainting)}>发给 TA 续画</button>
      </div>
      <details><summary>画画接口 · pencil-case</summary>
        <input aria-label="画画接口" value={url} onChange={e=>{setUrl(e.target.value);localStorage.setItem(pencilKey,e.target.value.trim())}}/>
        <p className="duet-hint">留空使用默认地址。续画会将画面发进私聊，开启图片识别后模型可见原图。绘图服务只接收笔画代码。</p>
      </details>
      <p className="duet-hint">画作自动保存在本机 · {drawing.strokes.length} 笔 · {Array.from(new Set(drawing.strokes.map(s => s.author))).join("、")}</p>
    </main>
  </section>;
}

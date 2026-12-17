"use client";
import { useEffect, useState } from "react";
import { request, type EbbConfig } from "@/lib/ebbingflow";
import { ArrowLeft, Search, RotateCw, Network, BookOpen } from "lucide-react";
import styles from "./memory-library.module.css";

type Entry = {id:string; text:string; time:string};
export function MemoryLibrary({config,back}:{config:EbbConfig;back:()=>void}) {
    const [graph, setGraph] = useState(false);
    const [query, search] = useState("");
    const [page, setPage] = useState(0);
    const [rows, setRows] = useState<Entry[]>([]);
    const [editing, edit] = useState<Entry>();
    const [busy, setBusy] = useState(true);
    const [error, report] = useState("");
    const [revision, refresh] = useState(0);
    const params = {user_id:config.userId, user_token:config.token, graph};
    useEffect(()=>{
        let valid = true;
        setBusy(true);
        report("");
        setRows([]);
        edit(undefined);
        const timer = setTimeout(()=>{
            request(config,"/library",{user_id:config.userId,user_token:config.token,graph,query:query.trim(),page},30000)
                .then(data=>{if(!Array.isArray(data.rows)) throw Error("服务未返回记忆列表"); if(valid) setRows(data.rows)})
                .catch(e=>{if(valid) report(e.message)})
                .finally(()=>{if(valid) setBusy(false)});
        },250);
        return ()=>{valid=false;clearTimeout(timer)};
    },[config,graph,query,page,revision]);
    async function change(row:Entry, text?:string) {
        if(text===undefined && !confirm(graph?"停用这条图谱关系？原文仍保留。":"删除这条云端原文？已提取的图谱关系和本机记录仍保留。")) return;
        setBusy(true);
        report("");
        try {
            await request(config,"/library",{...params,id:row.id,old:row.text,action:text===undefined?"remove":"edit",text},30000);
            if(rows.length===1 && page>0) setPage(page-1);
            refresh(n=>n+1);
        } catch(e) { report(e instanceof Error?e.message:"操作失败");setBusy(false) }
    }
    return <section className={styles.library}>
        <header><button aria-label="返回" onClick={back}><ArrowLeft size={18}/></button>
            <strong>EbbingFlow 记忆库</strong>
            <button aria-label="刷新" disabled={busy} onClick={()=>refresh(n=>n+1)}><RotateCw size={16}/></button></header>
        <nav>{[false,true].map(flag=><button key={String(flag)} disabled={busy} aria-pressed={graph===flag} onClick={()=>{setGraph(flag);setPage(0);search("")}}>
            {flag?<><Network size={16}/>关系图谱</>:<><BookOpen size={16}/>写入原文</>}</button>)}</nav>
        <label><Search size={17}/><input type="search" aria-label="检索记忆" placeholder="搜索人物、关键词…" value={query} maxLength={120} onChange={e=>{search(e.target.value);setPage(0)}}/></label>
        <small>{graph?"仅显示有效关系。停用后原文仍保留。":"当前用户的云端写入记录。修改不会同步更改图谱或本机原件。"}</small>
        <div role="status">{error || (busy?"正在同步…":!rows.length?"没有找到记忆":"")}</div>
        {rows.slice(0,15).map(row=><article key={row.id}>
            <small>{row.time?.replace("T"," ").slice(0,16) || "未标注时间"}</small>
            {editing?.id===row.id ? <><textarea aria-label="记忆内容" rows={7} value={editing.text} onChange={e=>edit({...editing,text:e.target.value})}/>
                <footer><button disabled={busy} onClick={()=>edit(undefined)}>取消</button><button disabled={busy||!editing.text.trim()} onClick={()=>change(row,editing.text.trim())}>保存</button></footer></>
            : <><p>{row.text}</p><footer><button disabled={busy} style={{color:"#ffb4bd"}} onClick={()=>change(row)}>{graph?"停用":"删除"}</button>
                {!graph&&<button disabled={busy} onClick={()=>edit(row)}>编辑</button>}</footer></>}
        </article>)}
        <header><button disabled={!page||busy} onClick={()=>setPage(page-1)}>上一页</button>第 {page+1} 页<button disabled={rows.length<=15||busy} onClick={()=>setPage(page+1)}>下一页</button></header>
    </section>
}

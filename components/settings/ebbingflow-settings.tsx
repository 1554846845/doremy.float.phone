"use client";
import { MemoryLibrary } from "./memory-library";
import { useState, useEffect } from "react";
import { loadEbb, saveEbb, migrateEbb, migrationReport, testEbb } from "@/lib/ebbingflow";

export function EbbSettings() {
    const [library, open] = useState(false);
    const [c, set] = useState(loadEbb);
    const [status, note] = useState("");
    const [busy, working] = useState(false);
    const [job, refresh] = useState(() => migrationReport(c));
    useEffect(() => {
        const check = () => refresh(migrationReport(c));
        check();
        window.addEventListener("ebb-progress", check);
        return () => window.removeEventListener("ebb-progress", check);
    }, [c]);
    function change(patch: Partial<typeof c>) {
        const next = { ...c, ...patch };
        try { saveEbb(next); set(next); note("已保存到本设备"); }
        catch { note("本地存储不可用，未保存"); }
    }
    async function run(migrate: boolean) {
        if (migrate && !confirm("将此浏览器所有角色的长期和核心记忆发送到 " + c.url + "，共用当前 UserID。继续？")) return;
        working(true);
        note("正在连接…");
        try { note(await (migrate ? migrateEbb(c, () => note("")) : testEbb(c))); }
        catch (e) { note((e instanceof Error ? e.message : "请求失败") + "。请检查地址、鉴权及跨域设置。迁移可重试。"); }
        finally { working(false); }
    }
    if (library) return <MemoryLibrary config={c} back={()=>open(false)}/>;
    return <fieldset disabled={busy || job.busy} style={{display:"grid",gap:16,padding:18,border:0,minWidth:0}}>
        <h2>EbbingFlow 记忆引擎</h2>
        <button style={{padding:16,borderRadius:18,background:"linear-gradient(120deg,#172239,#354463)",color:"#dcf9ff"}} onClick={()=>open(true)}>EbbingFlow 记忆库　↗</button>
        <p>启用后，江冬和角色的对话会发送至下方服务。聊天接口会生成回忆摘要，也可能留存查询。不同角色共享此用户的记忆空间。</p>
        {(["url","token","userId"] as const).map(k => <label key={k}>
            {{url:"服务地址",token:"鉴权 Token（可选）",userId:"UserID（可选）"}[k]}
            <input style={{width:"100%",padding:10,borderRadius:10,background:"var(--background)",color:"inherit",border:"1px solid var(--border)"}} autoComplete="off" type={k==="token"?"password":"text"} disabled={c.enabled} value={c[k]} onChange={e=>change({[k]:e.target.value.trim()})}/>
        </label>)}
        <p>服务地址可手动修改。HTTP 会明文传输对话和凭证，公网建议使用 HTTPS。</p>
        <button onClick={()=>void run(false)}>测试连接</button>
        <label><input type="checkbox" checked={c.enabled} onChange={e=>change({enabled:e.target.checked, disableSummary:e.target.checked})}/> 启用 EbbingFlow</label>
        <label><input type="checkbox" checked={c.disableSummary} onChange={e=>change({disableSummary:e.target.checked})}/> 关闭小手机自带自动总结</label>
        <p>启用 EbbingFlow 并勾选后，停用短期事件切片和自动总结，聊天不再注入自带事件摘要与长期总结。保留最近原始聊天消息和手写记忆。手动总结仍可使用，取消勾选后恢复注入。修改服务地址前请先停用。</p>
        <button onClick={()=>void run(true)}>分批迁移 / 续传长期和核心记忆</button>
        <small>可离开设置页，请保持网页打开。关闭后再次点击即可续传，每批最多 5 条。</small>
        {job.message && <p role="status">{job.message}</p>}
        <p role="status">{status}</p>
    </fieldset>;
}

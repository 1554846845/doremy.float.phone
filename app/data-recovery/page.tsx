"use client";

import { useEffect, useState } from "react";

type DatabaseReport = { name: string; stores: { name: string; count: number }[]; error?: string };

/** Opens only existing databases. Abort upgrades rather than creating a new DB. */
async function inspectDatabase(name: string): Promise<DatabaseReport> {
  return new Promise(resolve => {
    const request = indexedDB.open(name);
    request.onupgradeneeded = () => request.transaction?.abort();
    request.onerror = () => resolve({ name, stores: [], error: request.error?.message || "无法读取" });
    request.onblocked = () => resolve({ name, stores: [], error: "数据库被占用，请保留应用数据后重试" });
    request.onsuccess = async () => {
      const db = request.result;
      try {
        const stores = await Promise.all(Array.from(db.objectStoreNames).map(store => new Promise<{ name: string; count: number }>((done, reject) => {
          const tx = db.transaction(store, "readonly");
          const count = tx.objectStore(store).count();
          count.onsuccess = () => done({ name: store, count: count.result });
          count.onerror = () => reject(count.error);
          tx.onabort = () => reject(tx.error);
        })));
        resolve({ name, stores });
      } catch (error) {
        resolve({ name, stores: [], error: String(error) });
      } finally { db.close(); }
    };
  });
}

export default function DataRecoveryPage() {
  const [origin, setOrigin] = useState("");
  const [reports, setReports] = useState<DatabaseReport[]>([]);
  const [status, setStatus] = useState("正在只读检查原数据库…");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    setOrigin(location.origin);
    void (async () => {
      try {
        const known = ["AiPhoneChatDB", "AiPhoneKvDB", "AiPhoneSettingsDB"];
        const names = typeof indexedDB.databases === "function"
          ? (await indexedDB.databases()).flatMap(db => db.name ? [db.name] : []) : known;
        const result = await Promise.all(names.map(inspectDatabase));
        if (alive) { setReports(result); setStatus("检查完成。这里只读取记录数量，没有修改、迁移或删除数据。"); }
      } catch (error) { if (alive) setStatus(`读取失败，不代表数据为空：${String(error)}`); }
    })();
    return () => { alive = false; };
  }, []);
  const exportOriginal = async () => {
    setBusy(true);
    try {
      const { exportPortableBackup } = await import("@/lib/portable/export");
      const result = await exportPortableBackup(progress => setStatus(progress.detail));
      setStatus(`原始数据已导出：${result.filename}。请检查手机下载列表。`);
    } catch (error) { setStatus(`导出未完成：${String(error)}。请勿清除应用数据。`); }
    finally { setBusy(false); }
  };
  return <main style={{ minHeight: "100dvh", background: "#101116", color: "#e9ebf2", padding: "max(36px,env(safe-area-inset-top)) 20px", font: "16px/1.7 sans-serif", overflowWrap: "anywhere" }}>
    <h1 style={{ fontSize: 24 }}>原数据检查与保全</h1>
    <p>此页面不会生成示例角色，不会自动导入、覆盖或清除数据。</p>
    <p>当前数据地址：<strong>{origin}</strong></p>
    <p role="status">{status}</p>
    {reports.map(db => <section key={db.name} style={{ padding: 16, margin: "16px 0", border: "1px solid #555966", borderRadius: 12 }}>
      <h2 style={{ fontSize: 17 }}>{db.name}</h2>
      {db.error ? <p>{db.error}</p> : db.stores.map(store => <div key={store.name}>{store.name}：{store.count} 条</div>)}
    </section>)}
    <button disabled={busy} onClick={() => void exportOriginal()} style={{ padding: "14px 20px", fontSize: 16, borderRadius: 12, background: "#e8ebf3", color: "#12141a" }}>{busy ? "正在保全，请勿关闭…" : "导出当前全部原始数据"}</button>
    <p>若有记录但聊天界面为空，请先保全导出文件。若这里为空，也只说明当前地址下没有读到数据，不能判断其他地址或手机原目录里的数据已被删除。</p>
    <button onClick={() => location.assign("/")} style={{ color: "#d3defb", background: "transparent", border: 0, fontSize: 16 }}>返回小手机</button>
  </main>;
}

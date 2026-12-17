"use client";
import { uuid } from "@/lib/uuid";
import { useState } from "react";
import type { DiaryEntry } from "@/lib/diary-entry-types";
import { loadDiaryEntries, updateDiaryEntry } from "@/lib/diary-entry-storage";
import { generateDiaryAnnotation } from "@/lib/diary-entry-engine";

export function DiaryAnnotations({ entry }: { entry: DiaryEntry }) {
  const [items, setItems] = useState(entry.annotations || []);
  const [text, setText] = useState("");
  const [quote, setQuote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const append = (author: "user" | "character", content: string) => {
    const latest = loadDiaryEntries().find(row => row.id === entry.id);
    if (!latest) throw new Error("这篇日记已删除。");
    const next = [...(latest.annotations || []), { id: uuid(), author, content, quote: quote.trim() || undefined, createdAt: new Date().toISOString() }];
    updateDiaryEntry(entry.id, { annotations: next });
    setItems(next);
    window.dispatchEvent(new Event("diary-entries-updated"));
  };
  return <section className="diary-annotations">
    <h3>页边对话 · 批注</h3>
    {items.map(item => <article key={item.id}><small>{item.author === "user" ? "我" : entry.characterName} · {new Date(item.createdAt).toLocaleString("zh-CN")}</small>{item.quote && <blockquote>{item.quote}</blockquote>}<p>{item.content}</p></article>)}
    <input aria-label="引用日记原文" placeholder="引用原文（可选）" maxLength={500} value={quote} onChange={e => setQuote(e.target.value)} />
    <textarea aria-label="日记批注" placeholder="在这页留下你的话…" maxLength={2000} value={text} onChange={e => setText(e.target.value)} />
    <div className="diary-entry-detail-actions"><button disabled={busy || !text.trim()} onClick={() => { try { append("user", text.trim()); setText(""); setError(""); } catch (e) { setError(String(e)); } }}>留下批注</button><button disabled={busy} onClick={async () => {
      setBusy(true); setError("");
      try {
        if (text.trim()) { append("user", text.trim()); setText(""); }
        const latest = loadDiaryEntries().find(row => row.id === entry.id);
        if (!latest) throw new Error("这篇日记已删除。");
        append("character", await generateDiaryAnnotation(latest));
      } catch (e) { setError(e instanceof Error ? e.message : "批注失败，请重试。"); }
      finally { setBusy(false); }
    }}>{busy ? "TA正在批注…" : "邀请TA回应"}</button></div>
    {error && <p role="alert">{error}</p>}
  </section>;
}

"use client";
import { memo, useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Headphones, MessageCircle, Pause, Play, SkipBack, SkipForward, Sparkles } from "lucide-react";
import type { Character } from "@/lib/character-types";
import type { StudyRow } from "@/lib/study-plan";
import { changeStudyFocusMode, type StudyFocus, type StudyFocusMode } from "@/lib/study-focus";
import { controlStudyMusic, readStudyMusic } from "@/lib/study-music";

type StartOptions = Partial<Pick<StudyFocus, "mode" | "minutes" | "characterId" | "characterName" | "encouragement">>;
export function StudyFocusPage({ task, focus, characters, busy, onStart, onChanged, onFinish, onCancel }: {
  task?: StudyRow; focus: StudyFocus | null; characters: Character[]; busy: boolean;
  onStart: (options: StartOptions) => Promise<void>; onChanged: (focus: StudyFocus) => void;
  onFinish: () => Promise<boolean>; onCancel: () => void;
}) {
  const [mode, setMode] = useState<StudyFocusMode>(focus?.mode || "countdown");
  const initial = focus?.minutes || task?.expectedMinutes || 25;
  const [choice, setChoice] = useState(initial === 25 || initial === 45 ? String(initial) : "custom");
  const [custom, setCustom] = useState(String(initial));
  const [characterId, setCharacterId] = useState(focus?.characterId || characters.find(c => c.name === task?.noteAuthor)?.id || characters[0]?.id || "");
  const [message, setMessage] = useState("");
  const [changing, setChanging] = useState(false);
  const minutes = choice === "custom" ? Number(custom) : Number(choice);
  const selected = characters.find(c => c.id === characterId);
  const note = task?.note || focus?.encouragement;
  const buddy = task?.noteAuthor && note ? task.noteAuthor : focus?.characterName || selected?.name || "安静陪学";
  const apply = async (nextMode: StudyFocusMode, nextMinutes = minutes) => {
    setMode(nextMode);
    if (!focus) return;
    setChanging(true);
    try { const duration = nextMode === "stopwatch" && (!Number.isFinite(nextMinutes) || nextMinutes < 1 || nextMinutes > 720) ? focus.minutes : nextMinutes;
    const next = await changeStudyFocusMode(focus, nextMode, duration); onChanged(next); setMessage(""); }
    catch(e) { setMode(focus.mode || "countdown"); setChoice(focus.minutes === 25 || focus.minutes === 45 ? String(focus.minutes) : "custom"); setCustom(String(focus.minutes)); setMessage(e instanceof Error ? e.message : "切换失败，请重试"); }
    finally { setChanging(false); }
  };
  const start = async () => {
    const duration = mode === "stopwatch" && (!Number.isFinite(minutes) || minutes < 1 || minutes > 720) ? 25 : minutes;
    if (!Number.isFinite(duration) || duration < 1 || duration > 720) { setMessage("请填写1～720分钟的专注时长"); return; }
    try { await onStart({ mode, minutes: duration, characterId, characterName: selected?.name || "", encouragement: note || "" }); }
    catch(e) { setMessage(e instanceof Error ? e.message : "专注暂未保存，请重试"); }
  };
  const finish = async () => { const saved = await onFinish(); if (!saved) setMessage("专注记录暂未保存，请重试；计时状态已保留。"); return saved; };
  return <section className="study-focus-page" role="dialog" aria-modal="true" aria-label="专注计时页">
    <header><button className="study-icon-btn" disabled={busy || changing} aria-label={focus ? "退出专注并记录" : "返回学习计划"} onClick={() => { if (focus) void finish(); else onCancel(); }}><ArrowLeft size={20} /></button><div><small>A QUIET MOMENT FOR YOU</small><h2>{focus?.stoppedAt ? "专注记录待保存" : focus ? "专注进行中" : "留一段安静的时间"}</h2></div></header>
    <div className="study-focus-content">
      {focus && <StudyMusicBar />}
      <p className="study-focus-task-title">{focus?.title || task?.title}</p>
      <nav className="study-mode-tabs" aria-label="计时模式"><button disabled={busy || changing || !!focus?.stoppedAt} aria-pressed={mode === "countdown"} onClick={() => void apply("countdown")}><span>◷</span>番茄钟倒计时</button><button disabled={busy || changing || !!focus?.stoppedAt} aria-pressed={mode === "stopwatch"} onClick={() => void apply("stopwatch")}><span>↗</span>正计时</button></nav>
      {mode === "countdown" && <div className="study-duration"><div>{["25", "45", "custom"].map(value => <button key={value} disabled={busy || changing || !!focus?.stoppedAt} aria-pressed={choice === value} onClick={() => { setChoice(value); if (value !== "custom") void apply("countdown", Number(value)); }}>{value === "custom" ? "自定义" : `${value} 分钟`}</button>)}</div>{choice === "custom" && <label>自定义分钟数<input type="number" min={1} max={720} value={custom} onChange={e => setCustom(e.target.value)} onBlur={() => { if (focus) void apply("countdown"); }} /></label>}</div>}
      {focus ? <FocusClock focus={focus} busy={busy || changing} onFinish={finish} /> : <div className="study-focus-clock"><small>{mode === "countdown" ? "准备开始" : "从零开始，不必赶时间"}</small><strong>{mode === "countdown" ? String(Number.isFinite(minutes) ? minutes : 25).padStart(2, "0") : "00"}<span>:</span>00</strong><p>只要开始，就是今天的一点进步。</p></div>}
      {!focus && characters.length > 0 && <label className="study-buddy-select">陪学角色<select value={characterId} onChange={e => setCharacterId(e.target.value)}><option value="">安静陪学</option>{characters.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}</select></label>}
      <blockquote className="study-focus-buddy"><span><Sparkles size={19} /></span><div><small>{buddy} · {note ? "鼓励批注" : "陪学小提醒"}</small><p>{note || "慢慢来，先把眼前这一小步做好。休息一下也没有关系。"}</p></div><MessageCircle size={15} /></blockquote>
      <p className="study-focus-help">{focus ? "切换模式保留已专注时间，退出时自动记录。" : "倒计时到点自动收好这一段专注，正计时按实际时长记录。"}</p>
      {message && <p role="alert" className="study-form-status">{message}</p>}
    </div>
    <footer className="study-focus-footer">{focus ? <button className="study-primary" disabled={busy || changing} onClick={() => void finish()}><Check size={17} />{busy ? "正在记录…" : "结束专注并记录"}</button> : <button className="study-primary" disabled={busy} onClick={() => void start()}><Play size={17} />{busy ? "准备中…" : "开始这一段专注"}</button>}</footer>
  </section>;
}
function FocusClock({ focus, busy, onFinish }: { focus: StudyFocus; busy: boolean; onFinish: () => Promise<boolean> }) {
  const [now, setNow] = useState(Date.now);
  const attempted = useRef("");
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const elapsed = Math.max(0, Math.floor(((focus.stoppedAt ?? now) - focus.startedAt) / 1000));
  const countdown = focus.mode !== "stopwatch";
  const seconds = countdown ? Math.max(0, Math.ceil(focus.minutes * 60 - elapsed)) : elapsed;
  useEffect(() => {
    const token = `${focus.id}:${focus.mode}:${focus.minutes}`;
    if (countdown && seconds === 0 && !busy && attempted.current !== token) { attempted.current = token; void onFinish(); }
  }, [countdown, seconds, busy, focus.id, focus.mode, focus.minutes, onFinish]);
  const hours = Math.floor(seconds / 3600);
  return <div className="study-focus-clock"><small>{countdown ? "把注意力交给眼前" : "已经专注的时间"}</small><strong role="timer" aria-live="off">{hours > 0 && <>{String(hours).padStart(2, "0")}<span>:</span></>}{String(Math.floor(seconds / 60) % 60).padStart(2, "0")}<span>:</span>{String(seconds % 60).padStart(2, "0")}</strong><p>{countdown && !seconds ? "这一小段努力，已经收好了。" : "呼吸一下，不用着急。"}</p></div>;
}
const StudyMusicBar = memo(function StudyMusicBar() {
  const [music, setMusic] = useState(readStudyMusic);
  const refresh = () => setMusic(previous => { const next = readStudyMusic(); return JSON.stringify(previous) === JSON.stringify(next) ? previous : next; });
  useEffect(() => { const timer = setInterval(refresh, 1500); return () => clearInterval(timer); }, []);
  const control = (action: "toggle" | "next" | "prev") => { controlStudyMusic(action); refresh(); };
  return <div className="study-focus-music" aria-label="当前酷狗播放状态"><span className={music.playing ? "study-music-on" : ""}><Headphones size={18} /></span><div><b>{music.title}</b><small>{music.available ? `${music.playing ? "播放中" : "已暂停"} · ${music.artist}` : music.artist}</small></div><button aria-label="酷狗上一首" disabled={!music.available} onClick={() => control("prev")}><SkipBack size={15} /></button><button aria-label={music.playing ? "暂停酷狗" : "继续酷狗播放"} disabled={!music.available} onClick={() => control("toggle")}>{music.playing ? <Pause size={16} /> : <Play size={16} />}</button><button aria-label="酷狗下一首" disabled={!music.available} onClick={() => control("next")}><SkipForward size={15} /></button></div>;
});

"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, Mail, StickyNote } from "lucide-react";
import { DiarySnow } from "./diary-snow";
import { WinterMusicBox } from "./winter-music-box";
import { runDiaryEntryTimerCheck } from "@/lib/diary-entry-timer-service";

import { DiaryEntriesApp } from "./diary-entries-app";
import { NoteWallApp } from "./note-wall-app";

type DiaryAppProps = {
  onClose: () => void;
  onNotice?: (message: string) => void;
};

type DiaryView = "home" | "entries" | "notewall";

const NOTE_WALL_UI_ENABLED = false;

export function DiaryApp({ onClose, onNotice }: DiaryAppProps) {
  const [view, setView] = useState<DiaryView>("home");
  useEffect(() => { void runDiaryEntryTimerCheck({ catchUp: true }); }, []);
  const todayLabel = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "2-digit",
  }).format(new Date()).toUpperCase();

  if (NOTE_WALL_UI_ENABLED && view === "notewall") {
    return <NoteWallApp onBack={() => setView("home")} onNotice={onNotice} />;
  }

  if (view === "entries") {
    return <DiaryEntriesApp onBack={() => setView("home")} onNotice={onNotice} />;
  }

  return (
    <section className="diary-app">
      <DiarySnow />
      <WinterMusicBox />
      <header className="diary-app-header">
        <button type="button" className="diary-icon-btn" onClick={onClose} aria-label="返回桌面">
          <ChevronLeft size={20} />
        </button>
        <div>
          <h1>手记</h1>
          <p>记录角色留下的话</p>
        </div>
        <span className="diary-header-spacer" />
      </header>

      <main className="diary-home">
        <div className="diary-home-intro"><span>LETTERS IN THE SNOW</span><h2>见字，如晤。</h2><p>有些话，留在安静的夜里。</p></div>
        <button type="button" className="diary-feature-card diary-feature-card-entry" onClick={() => setView("entries")}>
          <span className="diary-envelope-fold" aria-hidden="true" />
          <span className="diary-feature-card-head">
            <span className="diary-feature-label">PRIVATE CORRESPONDENCE</span>
            <span className="diary-feature-number">{todayLabel}</span>
          </span>
          <span className="diary-feature-main">
            <span className="diary-feature-icon">
              <Mail size={21} strokeWidth={1} />
            </span>
            <span>
              <strong>日记</strong>
              <em>角色写给你的未寄之信</em>
            </span>
          </span>
          <span className="diary-feature-bottom" aria-hidden="true">
            <span className="diary-envelope-signature">Yours, always</span>
            <span className="diary-feature-weather">NO. 001 · 点击拆阅</span>
          </span>
        </button>

        {NOTE_WALL_UI_ENABLED ? (
          <button type="button" className="diary-feature-card diary-feature-card-primary" onClick={() => setView("notewall")}>
            <span className="diary-feature-punches diary-feature-punches-left" aria-hidden="true" />
            <span className="diary-feature-punches diary-feature-punches-right" aria-hidden="true" />
            <span className="diary-feature-card-head">
              <span className="diary-feature-label">NOTES</span>
              <span className="diary-feature-number">{todayLabel}</span>
            </span>
            <span className="diary-feature-main">
              <span className="diary-feature-icon">
                <StickyNote size={20} strokeWidth={1.55} />
              </span>
              <span>
                <strong>便签墙</strong>
                <em>公开贴上的心情和留言</em>
              </span>
            </span>
            <span className="diary-feature-bottom" aria-hidden="true">
              <span className="diary-feature-barcode" />
              <span className="diary-feature-weather">CLOUDY 22C / HUM 68%</span>
            </span>
          </button>
        ) : null}
      </main>
    </section>
  );
}

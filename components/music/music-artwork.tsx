"use client";
import { useState } from "react";
import { Music2, UserRound } from "lucide-react";
import { normalizeMusicArtwork } from "@/lib/music-artwork";

export function MusicArtwork({ src, alt = "", className, avatar = false }: { src?: string | null; alt?: string; className?: string; avatar?: boolean }) {
  const normalized = normalizeMusicArtwork(src);
  const [failed, setFailed] = useState("");
  const Icon = avatar ? UserRound : Music2;
  // Native images also support local avatar/blob URLs in the Android WebView.
  /* eslint-disable @next/next/no-img-element */
  return normalized && failed !== normalized
    ? <img src={normalized} alt={alt} className={className} referrerPolicy="no-referrer" draggable={false} onError={() => setFailed(normalized)} />
    : <span role="img" aria-label={alt || (avatar ? "默认头像" : "默认音乐封面")} className={`${className || ""} music-artwork-fallback`}><Icon size={avatar ? 28 : 18} /></span>;
}

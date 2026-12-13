import { getMusicControlBridge } from "./music-control-bridge";
import { loadActiveAccountId } from "./account-client";
export type StudyMusic = { available: boolean; title: string; artist: string; playing: boolean };
export function readStudyMusic(): StudyMusic {
  const state = getMusicControlBridge()?.getState(); const track = state?.currentTrack;
  if (!track?.kugou || (track.listenScope && track.listenScope.accountId !== loadActiveAccountId())) return { available: false, title: "酷狗暂未播放", artist: "可以先到音乐应用选一首歌", playing: false };
  return { available: true, title: track.title, artist: track.artist, playing: !!state?.isPlaying };
}
export function controlStudyMusic(action: "toggle" | "next" | "prev"): StudyMusic {
  const bridge = getMusicControlBridge(), state = readStudyMusic();
  if (!bridge || !state.available) return state;
  if (action === "toggle") { if (state.playing) bridge.pause(); else bridge.resume(); }
  else if (action === "next") bridge.next(); else bridge.prev();
  return readStudyMusic();
}

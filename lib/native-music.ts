import { uuid } from "./uuid";

type Bridge = {
    nativeMusic: (json: string) => void;
    musicChunk: (id: string, data: string, first: boolean) => boolean;
};
type State = { id: string; event: string; position: number; duration: number; playing: boolean };
export type MusicAudio = Pick<HTMLAudioElement, "volume" | "currentTime" | "duration" | "src" | "currentSrc" |
    "paused" | "readyState" | "seeking" | "play" | "pause" | "load" | "getAttribute" | "removeAttribute"> & EventTarget;

export function createMusicAudio(): MusicAudio {
    const bridge = (window as Window & { AndroidShell?: Bridge }).AndroidShell;
    return bridge?.nativeMusic ? new NativeMusic(bridge) : new Audio();
}

export function setMusicSource(audio: MusicAudio, source: string, track: {title: string; artist: string}) {
    if (audio instanceof NativeMusic) {
        audio.title = track.title;
        audio.artist = track.artist;
    }
    audio.src = source;
}

class NativeMusic extends EventTarget {
    private id = "";
    private url = "";
    private level = 0.8;
    private seconds = 0;
    private sent = false;
    private uploading = false;
    private wanted = false;
    title = "";
    artist = "";
    paused = true;
    duration = 0;
    readyState = 0;
    seeking = false;

    constructor(private bridge: Bridge) { super(); }
    private send(action: string, extra = {}) {
        this.bridge.nativeMusic(JSON.stringify({ action, id: this.id, ...extra }));
    }
    private receive = (event: Event) => {
        const s = (event as CustomEvent<State>).detail;
        if (!s || s.id !== this.id) return;
        if (s.event === "error") {
            this.sent = this.wanted = false;
            this.readyState = 0;
            this.dispatchEvent(new Event("error"));
            return;
        }
        this.seconds = s.position / 1000;
        this.duration = s.duration / 1000;
        if (s.event === "progress") { this.dispatchEvent(new Event("timeupdate")); return; }
        if (s.event === "ready") {
            this.readyState = 4;
            this.dispatchEvent(new Event("loadedmetadata"));
            return;
        }
        if (this.paused === s.playing) {
            this.paused = !s.playing;
            this.wanted = s.playing;
            this.dispatchEvent(new Event(s.playing ? "play" : "pause"));
        }
        this.dispatchEvent(new Event("timeupdate"));
        if (s.event === "ended") this.dispatchEvent(new Event("ended"));
    };
    get volume() { return this.level; }
    set volume(value: number) {
        this.level = value;
        if (this.sent) this.send("volume", { value });
    }
    get currentTime() { return this.seconds; }
    set currentTime(value: number) {
        this.seconds = value;
        if (this.sent) this.send("seek", { value: Math.round(value * 1000) });
    }
    get currentSrc() { return this.url; }
    get src() { return this.url; }
    set src(value: string) {
        if (this.id) this.send("clear");
        window.removeEventListener("native-music-state", this.receive);
        this.id = value ? uuid() : "";
        this.url = value;
        this.seconds = this.duration = this.readyState = 0;
        this.sent = this.uploading = this.wanted = false;
        this.paused = true;
        if (value) window.addEventListener("native-music-state", this.receive);
    }
    getAttribute(name: string) { return name === "src" && this.url || null; }
    removeAttribute(name: string) { if (name === "src") this.src = ""; }
    load() { /* Source changes reset the native player. */ }
    pause() {
        this.wanted = false;
        if (this.sent) this.send("pause");
    }
    async play() {
        if (!this.url) return;
        this.wanted = true;
        if (this.sent) { this.send("play"); return; }
        if (this.uploading) return;
        const id = this.id;
        this.uploading = true;
        try {
            const url = new URL(this.url, location.href);
            const local = ["blob:", "data:"].includes(url.protocol);
            if (local) {
                const blob = await (await fetch(url)).blob();
                if (!blob.size || blob.size > 256 * 1024 * 1024) throw Error("文件大小超出限制");
                for (let i = 0; i < blob.size; i += 196608) {
                    const data = new Uint8Array(await blob.slice(i, i + 196608).arrayBuffer());
                    if (id !== this.id || !this.wanted) return;
                    let binary = "";
                    for (let j = 0; j < data.length; j += 8192)
                        binary += String.fromCharCode(...data.subarray(j, j + 8192));
                    if (!this.bridge.musicChunk(id, btoa(binary), i === 0)) throw Error("音频传输失败");
                }
            }
            if (id !== this.id || !this.wanted) return;
            this.send("open", { url: local ? "" : url.href, title: this.title, artist: this.artist,
                position: Math.round(this.seconds * 1000), volume: this.level });
            this.sent = true;
        } catch {
            if (id === this.id) this.dispatchEvent(new Event("error"));
        } finally { if (id === this.id) this.uploading = false; }
    }
}

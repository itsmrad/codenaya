import type { Part } from "./part";

export const audioBar: Part = {
  needs: /\b(?:podcasts?|audio ?books?|audio|music (?:player|app)|playlists?|mix ?tapes?|guided meditations?|sound ?scapes?)\b/i,
  inKits: ["retro-dial"],
  from: "Plyr v3.8.5, MIT, © Sam Potts; ElevenLabs UI ab51fc7, MIT, © Eleven Labs Inc.",
  code: `// src/components/audio-bar.tsx: without a working src it runs as a clock and says so
// Adapted from Plyr, ElevenLabs UI (MIT, © Sam Potts, Eleven Labs Inc.)
const clock = (s: number) => new Date(s * 1000).toISOString().slice(s < 3600 ? 14 : 11, 19);
export function AudioBar({ tracks }: { tracks: { title: string; seconds: number; src?: string }[] }) {
  const [at, setAt] = useState(0), [time, setTime] = useState(0), [on, setOn] = useState(false), [speed, setSpeed] = useState(1), [broken, setBroken] = useState("");
  const audio = useRef<HTMLAudioElement>(null), { title, seconds, src } = tracks[at], silent = !src || src === broken;
  const seek = (to: number) => { audio.current!.currentTime = to; setTime(to); };
  const pick = (i: number) => { seek(0); setAt(i % tracks.length); setOn(i < tracks.length); };
  useEffect(() => {
    const el = audio.current!;
    el.playbackRate = speed;
    if (!on) return el.pause();
    if (time >= seconds) return pick(at + 1);
    if (!silent) el.play().catch(() => {});
    const timer = setInterval(() => setTime(silent ? time + speed / 4 : el.ended ? seconds : el.currentTime), 250);
    return () => clearInterval(timer);
  });
  return <section className="rounded-3xl bg-card p-6 text-xl md:p-10">
    <audio ref={audio} src={src} onError={() => setBroken(src!)} />
    <h2 className="text-3xl font-semibold">{title}</h2>
    {silent && "No sound, only the time runs."}
    <p className="text-[clamp(4rem,19vw,8rem)] font-bold tabular-nums">{clock(time)}</p>
    <input type="range" min={0} max={seconds} value={time} onChange={(e) => seek(+e.target.value)} aria-label="Position" className="h-7 w-full accent-primary [zoom:1.7]" />
    <div className="flex items-center justify-between py-4">
      <button onClick={() => setOn(!on)} className="h-14 rounded-full bg-primary px-8 text-primary-foreground">{on ? "Pause" : "Play"}</button>
      <button onClick={() => setSpeed(speed % 2 + 0.5)} className="h-14 underline">Speed {speed}</button>
      {clock(seconds)}
    </div>
    {tracks.map((track, i) => <button key={i} onClick={() => pick(i)} aria-current={i === at} className="w-full rounded-xl p-3 text-left aria-current:bg-field-1 aria-current:text-field-foreground">{track.title}</button>)}
  </section>;
}`,
};

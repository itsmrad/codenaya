import type { Part } from "./part";

export const photoBox: Part = {
  needs: /\b(?:(?:photo|picture|image)s?[ -]?(?:galler(?:y|ies)|albums?|grids?|walls?|books?)|galler(?:y|ies) of|lightbox|photograph(?:er|ers|y))\b/i,
  inKits: ["photo-names", "photo-market", "photo-feed"],
  from: "AstroWind 14e1a69, MIT, © onWidget",
  code: `// src/components/photo-box.tsx: shape: "col-span-2", "row-span-2" or both; without src a drawing
// Adapted from AstroWind (MIT, © onWidget)
type Photo = { title: string; src?: string; shape?: string };
function Picture({ src, title, className }: Photo & { className: string }) {
  const [broken, setBroken] = useState("");
  if (src && src !== broken) return <img src={src} alt={title} onError={() => setBroken(src)} className={className} />;
  return <svg viewBox="0 0 8 6" preserveAspectRatio="xMidYMid slice" role="img" aria-label={title} className={cn("bg-field-1 fill-field-3", className)}><path d="M0 6V4l3-1 2 1.5L6 4l2 1v1z" /><circle cx="4" cy="1.8" r=".7" /></svg>;
}
export function PhotoBox({ photos }: { photos: Photo[] }) {
  const [at, setAt] = useState(0), view = useRef<HTMLDialogElement>(null);
  const go = (step: number) => setAt((at + step + photos.length) % photos.length);
  if (!photos.length) return "No photos yet.";
  return <>
    <div className="grid auto-rows-[min(40vw,14rem)] grid-flow-dense grid-cols-2 gap-3 md:grid-cols-4">
      {photos.map((photo, i) => <button key={i} onClick={() => { setAt(i); view.current!.showModal(); }} className={cn("overflow-hidden rounded-2xl", photo.shape)}><Picture {...photo} className="size-full object-cover" /></button>)}
    </div>
    <dialog ref={view} aria-label="Picture" onKeyDown={({ key }) => go(key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0)} className="h-dvh max-h-none w-screen max-w-none flex-col gap-4 bg-background p-4 text-foreground open:flex">
      <Picture {...photos[at]} className="min-h-0 flex-1 object-contain" />
      <h2 className="text-3xl font-semibold">{photos[at].title}</h2>
      <div className="flex items-center gap-3">
        {[-1, 1].map((step) => <button key={step} onClick={() => go(step)} className="h-12 rounded-full bg-primary px-5 text-primary-foreground">{step < 0 ? "← Back" : "Next →"}</button>)}
        {at + 1} / {photos.length}
        <button onClick={() => view.current!.close()} className="ml-auto h-12 underline">Close</button>
      </div>
    </dialog>
  </>;
}`,
};

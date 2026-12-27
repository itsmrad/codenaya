import type { DesignKit } from "./kit";

export const quietPage: DesignKit = {
  look: "quiet page: a writing page in off-white or soft black with one book face, nothing around the words, marked words in one highlighter colour, each with a short note in the margin",
  asked: /\b(?:distraction-?free|quiet|book-?like)\b/gi,
  subject: /\b(?:(?<!release |delivery )notes|note-?taking|writing|writers?|docs|document editor|journal(?:ing)?|diary|wiki|knowledge base|essays?|manuscripts?|markdown|blog editor|screenplays?)\b/gi,
  themes: [
    { light: ["#FDFDFC", "#F3F3F1", "#1B1B1A", "#5F5F5B", "#1B1B1A", "#FFFFFF"], dark: ["#171716", "#1F1F1E", "#E9E8E4", "#A5A49F", "#E9E8E4", "#1B1B1A"], fields: ["#FFE45C"] },
    { light: ["#FAF6EE", "#F1EADD", "#231C12", "#62574A", "#231C12", "#FFFAF0"], dark: ["#17130D", "#211B14", "#EFE7D9", "#ADA08D", "#EFE7D9", "#231C12"], fields: ["#FFC2A0"] },
    { light: ["#FCFBFA", "#F4F1F0", "#1E1A1A", "#635A5A", "#1E1A1A", "#FFFFFF"], dark: ["#181516", "#221E1F", "#EDE7E6", "#AAA1A1", "#EDE7E6", "#1E1A1A"], fields: ["#FFC0D2"] },
  ],
  fonts: { heading: ["Newsreader", [400, 500]], text: ["Hanken Grotesk", [400, 500, 600]] },
  radius: "0.625rem",
  rules: [
    "Page: h-dvh, a 290px list on bg-card that hides by a full row at its very bottom, then the page. On phones the list starts closed as one round-cornered button at the bottom left and lies over the page when open. No toolbar full of buttons: a word count, Focus and the theme button.",
    "The text column is at most 640px, 21px font-display leading-[1.58]; the title clamp(38px,4.2vw,58px) font-normal. Controls and notes are the sans at 16px.",
    "Title, text and notes are edited in place and get no box and no ring on focus: the caret, and for the title a thin line in field-1.",
    "The highlighter colour is the only colour: marked words, the line beside their note, the pressed Focus button.",
    "Saving is by itself, shown as one quiet word. A new page opens with the caret in its title.",
    "Vary: what stands in the margin (notes, dates, sources, word goals), how the list is ordered.",
  ],
  sample: { about: "short personal texts", topic: /\b(?:notes|journal|writing|diary)/i, names: [] },
  code: `// src/components/page-list.tsx
type Page = { id: string; title: string; text: string; when: string; notes: { id: string; words: string; note: string }[] };
export function PageList({ pages, picked, onPick, onNew }: { pages: Page[]; picked: string; onPick: (id: string) => void; onNew: () => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(innerWidth >= 768 && localStorage.getItem("pages") !== "closed"), []);
  const toggle = () => { localStorage.setItem("pages", open ? "closed" : "open"); setOpen(!open); };
  const row = "flex h-11 w-full shrink-0 items-center gap-3 rounded-[10px] px-3 font-semibold whitespace-nowrap hover:bg-secondary";
  return (
    <aside className={cn("flex min-h-0 shrink-0 flex-col bg-card max-md:fixed max-md:z-20", open ? "w-[290px] p-3 max-md:inset-y-0 max-md:left-0" : "p-1 max-md:bottom-3 max-md:left-3 max-md:rounded-[14px] md:w-[68px] md:p-3")}>
      <button onClick={onNew} className={cn(row, !open && "max-md:hidden")}><Plus className="size-5 shrink-0" /><span className={open ? "" : "sr-only"}>New page</span></button>
      <nav aria-label="Pages" className={cn("mt-2.5 flex-1 overflow-y-auto", !open && "invisible max-md:hidden")}>
        {pages.map(({ id, title, when }) => <button key={id} aria-current={id === picked} onClick={() => { onPick(id); if (innerWidth < 768) setOpen(false); }} className="mb-0.5 block w-full rounded-[10px] px-3 py-2.5 text-left hover:bg-secondary aria-[current=true]:bg-background"><b className="block truncate font-display text-[19px] leading-tight font-medium">{title || "No title yet"}</b><span className="text-[15px] text-muted-foreground">{when}</span></button>)}
      </nav>
      <button onClick={toggle} aria-expanded={open} className={row}><PanelLeft className="size-5 shrink-0" /><span className={open ? "" : "sr-only"}>{open ? "Hide the list" : "Show the list"}</span></button>
    </aside>
  );
}

// src/components/page-editor.tsx: a textarea lies exactly over a copy of its text; the copy gives the height and shows the marks
const cut = (text: string, notes: Page["notes"]) => {
  const parts: { text: string; id?: string }[] = [];
  let at = 0;
  for (const { id, words } of [...notes].sort((a, b) => text.indexOf(a.words) - text.indexOf(b.words))) {
    const start = text.indexOf(words, at);
    if (start < 0) continue;
    parts.push({ text: text.slice(at, start) }, { text: words, id });
    at = start + words.length;
  }
  return [...parts, { text: text.slice(at) }];
};
export function PageEditor({ page, focus, onChange }: { page: Page; focus: boolean; onChange: (page: Page) => void }) {
  const { title, text, notes } = page;
  const copy = useRef<HTMLDivElement>(null), side = useRef<HTMLDivElement>(null), [chosen, setChosen] = useState("");
  // Each note stands beside its words, or under the note before it.
  useEffect(() => {
    const place = () => {
      let free = 0;
      for (const note of side.current?.children ?? []) {
        const mark = copy.current?.querySelector<HTMLElement>('[data-note="' + note.id + '"]'), top = Math.max(free, mark?.offsetTop ?? free);
        (note as HTMLElement).style.top = top + "px";
        free = top + (note as HTMLElement).offsetHeight + 16;
      }
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [text, notes, focus]);
  const mark = () => { onChange({ ...page, notes: [...notes, { id: "n" + Date.now(), words: chosen, note: "" }] }); setChosen(""); };
  const same = "col-start-1 row-start-1 w-full font-display text-xl leading-[1.58] break-words whitespace-pre-wrap md:text-[21px]";
  return (
    <div className="mx-auto grid w-full max-w-[930px] grid-cols-1 gap-x-[52px] gap-y-7 px-5 pt-6 pb-[40vh] md:pt-11 xl:grid-cols-[minmax(0,640px)_236px]">
      <textarea rows={1} value={title} autoFocus={!title} onChange={(event) => onChange({ ...page, title: event.target.value.replace("\\n", "") })} aria-label="Title" placeholder="Title"
        className="field-sizing-content w-full resize-none border-b-3 border-transparent bg-transparent pb-1.5 font-display text-[clamp(38px,4.2vw,58px)] leading-[1.05] tracking-[-0.03em] outline-3 outline-transparent placeholder:text-muted-foreground focus:border-field-1 xl:col-span-2 xl:max-w-[640px]" />
      <div className="relative grid min-h-72 content-start">
        <div ref={copy} aria-hidden className={cn(same, "text-transparent")}>{cut(text, notes).map((part, index) => (part.id ? <mark key={part.id} data-note={part.id} className="rounded-[3px] bg-field-1 text-transparent dark:bg-field-1/35">{part.text}</mark> : <span key={index}>{part.text}</span>))}{" "}</div>
        <textarea value={text} onChange={(event) => onChange({ ...page, text: event.target.value })} onSelect={({ currentTarget: { value, selectionStart, selectionEnd } }) => setChosen(value.slice(selectionStart, selectionEnd).trim())} aria-label="Text" placeholder="Start writing" className={cn(same, "h-full resize-none overflow-hidden bg-transparent outline-3 outline-transparent placeholder:text-muted-foreground")} />
        {chosen && !notes.some(({ words }) => words === chosen) && <button onMouseDown={(event) => event.preventDefault()} onClick={mark} className="fixed bottom-6 left-1/2 z-10 flex h-11 -translate-x-1/2 items-center gap-2.5 rounded-[10px] bg-foreground px-4 font-semibold whitespace-nowrap text-background"><i aria-hidden className="size-4 rounded bg-field-1" />Mark and add a note</button>}
      </div>
      <div ref={side} className={cn("relative max-xl:grid max-xl:content-start max-xl:gap-5", focus && "hidden")}>
        {notes.map(({ id, words, note }) => (
          <div key={id} id={id} className="w-full border-l-3 border-field-1 pl-3.5 transition-[top] xl:absolute">
            <textarea rows={1} value={note} onChange={(event) => onChange({ ...page, notes: notes.map((other) => (other.id === id ? { ...other, note: event.target.value } : other)) })} aria-label={"Note on: " + words} placeholder="Write a note" className="field-sizing-content block w-full resize-none bg-transparent leading-snug outline-3 outline-transparent placeholder:text-muted-foreground" />
            <button onClick={() => onChange({ ...page, notes: notes.filter((other) => other.id !== id) })} className="min-h-11 text-[15px] text-muted-foreground hover:text-foreground hover:underline">Remove</button>
          </div>
        ))}
      </div>
    </div>
  );
}`,
};

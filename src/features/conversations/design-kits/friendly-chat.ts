import type { DesignKit } from "./kit";

export const friendlyChat: DesignKit = {
  look: "friendly chat: a pale list at the left, a white thread at the right, very round bubbles, your own words in one bright colour",
  asked: /\b(?:chat-?like|messenger-?style)\b/gi,
  subject: /\b(?:chats?|chat-?bots?|messag(?:ing|enger)|(?:shared|team|support|group) inbox|conversations|direct messages|(?:ai|support|virtual) (?:assistants?|agents?))\b/gi,
  themes: [
    { light: ["#FFFFFF", "#F4F2F0", "#161413", "#5F5955", "#161413", "#FFFFFF"], dark: ["#141312", "#1F1D1B", "#F5F1EE", "#A9A29D", "#F5F1EE", "#161413"], fields: ["#FF94BE", "#FFC53D", "#FF7A4D", "#A8DDB5"] },
    { light: ["#FFFDF8", "#F6F0E4", "#1B1610", "#62584A", "#1B1610", "#FFFDF8"], dark: ["#14110D", "#211C16", "#F8F1E5", "#B0A595", "#F8F1E5", "#1B1610"], fields: ["#FFB067", "#F5B7C8", "#FFD84A", "#B9DDE6"] },
    { light: ["#FFFFFF", "#F5F3EC", "#17150F", "#5E5A4D", "#17150F", "#FFFFFF"], dark: ["#131210", "#1E1C18", "#F6F3EA", "#ABA695", "#F6F3EA", "#17150F"], fields: ["#FFD84A", "#FF9C82", "#BFE3F2", "#F5B8D0"] },
  ],
  fonts: { heading: ["Onest", [400, 500, 600, 700]] },
  radius: "1.125rem",
  rules: [
    "Page: h-dvh, the list 348px and foldable to 92px by a full row at its very bottom. On phones either the list or one thread.",
    "Bubbles are rounded-[20px] with one 6px corner at the speaker's side, max 560px. Yours are bg-field-1, the others' bg-secondary.",
    "If someone waits for an answer, one quiet strip on top says who and what.",
    "Faces are photos or initials, never drawn. An assistant answers in plain text without a bubble (plain).",
    "Vary: files or cards inside a bubble, a third column for a support team.",
  ],
  sample: { about: "a family planning a dinner", topic: /\b(?:family|dinner)/i, names: [] },
  code: `// src/components/face.tsx
const FACES = ["bg-field-2", "bg-field-3", "bg-field-4", "bg-field-1"];
export function Face({ name, src, className }: { name: string; src?: string; className?: string }) {
  const colour = FACES[[...name].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % FACES.length];
  return (
    <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-full font-bold text-field-foreground", colour, className)}>
      {src ? <img src={src} alt="" className="size-full rounded-full object-cover" /> : name.slice(0, 1)}
    </span>
  );
}

// src/components/chat-frame.tsx: open only matters on phones
type Chat = { id: string; name: string; last: string; when: string; unread: number; src?: string };
export function ChatFrame({ title, chats, picked, open, onPick, theme, children }: { title: string; chats: Chat[]; picked: string; open: boolean; onPick: (id: string) => void; theme: ReactNode; children: ReactNode }) {
  const [slim, setSlim] = useState(() => localStorage.getItem("list") === "slim");
  useEffect(() => localStorage.setItem("list", slim ? "slim" : "wide"), [slim]);
  return (
    <div className={cn("grid h-dvh grid-cols-1 overflow-hidden", slim ? "md:grid-cols-[92px_minmax(0,1fr)]" : "md:grid-cols-[348px_minmax(0,1fr)]")}>
      <aside className={cn("flex min-h-0 min-w-0 flex-col bg-card px-3.5 pt-5 pb-3", open && "max-md:hidden")}>
        <h1 className={cn("px-2.5 pb-3.5 text-[25px] font-bold tracking-[-0.04em]", slim && "md:sr-only")}>{title}</h1>
        <nav aria-label="Conversations" className="grid flex-1 grid-cols-1 content-start gap-1 overflow-y-auto">
          {chats.map(({ id, name, last, when, unread, src }) => (
            <button key={id} aria-current={id === picked} aria-label={name} onClick={() => onPick(id)} className={cn("relative flex items-center gap-3 rounded-[18px] p-2.5 text-left hover:bg-secondary md:aria-[current=true]:bg-background", slim && "md:justify-center")}>
              <Face name={name} src={src} className="size-[50px] text-xl" />
              <span className={cn("min-w-0 flex-1", slim && "md:hidden")}>
                <span className="flex justify-between gap-2"><b className="truncate font-semibold">{name}</b><span className="shrink-0 text-sm text-muted-foreground">{when}</span></span>
                <span className={cn("block truncate pr-8 text-[15px]", unread ? "font-semibold" : "text-muted-foreground")}>{last}</span>
              </span>
              {unread > 0 && <i aria-hidden className={cn("absolute right-2.5 bottom-3 grid h-6 min-w-6 place-items-center rounded-full bg-field-1 px-1.5 text-sm font-bold text-field-foreground not-italic", slim && "md:top-1 md:right-0 md:bottom-auto")}>{unread}</i>}
            </button>
          ))}
        </nav>
        <div className="mt-2 border-t border-border pt-2">
          {theme}
          <button onClick={() => setSlim(!slim)} aria-expanded={!slim} className={cn("flex h-11 w-full items-center gap-3.5 rounded-[14px] px-3 font-medium hover:bg-secondary max-md:hidden", slim && "justify-center")}><PanelLeft className="size-5 shrink-0" /><span className={slim ? "sr-only" : ""}>Fold the list</span></button>
        </div>
      </aside>
      <main className={cn("flex min-h-0 min-w-0 flex-col", !open && "max-md:hidden")}>{children}</main>
    </div>
  );
}

// src/components/thread.tsx: from "me" is the user; plain is the assistant’s name
type Message = { id: string; from: string; at: string; text: string };
export function Thread({ name, about, messages, newFrom, waiting, writing, plain, onBack, onSend }: { name: string; about: string; messages: Message[]; newFrom?: string; waiting?: string; writing?: string; plain?: string; onBack: () => void; onSend: (text: string) => void }) {
  const [text, setText] = useState(""), end = useRef<HTMLDivElement>(null);
  useEffect(() => end.current?.scrollIntoView({ block: "end" }), [messages.length, writing]);
  return (
    <>
      <header className="flex items-center gap-3 border-b border-border px-4 py-3.5 md:px-6">
        <button onClick={onBack} aria-label="Back to all conversations" className="-ml-2 grid size-11 place-items-center md:hidden"><ChevronRight className="size-6 rotate-180" /></button>
        <Face name={name} className="size-11 text-lg" /><div className="min-w-0"><h2 className="truncate text-[19px] leading-tight font-bold tracking-tight">{name}</h2><p className="truncate text-[15px] text-muted-foreground">{about}</p></div>
      </header>
      {waiting && <p className="mx-4 mt-4 rounded-[18px] bg-secondary px-4 py-3.5 font-medium md:mx-6">{waiting}</p>}
      <div aria-live="polite" className="flex flex-1 flex-col overflow-y-auto px-4 pb-4 before:mt-auto md:px-6">
        {messages.map(({ id, from, at, text: words }, index) => {
          const mine = from === "me", first = messages[index - 1]?.from !== from || id === newFrom, last = messages[index + 1]?.from !== from;
          return (
            <div key={id} className={cn("flex flex-col", mine ? "items-end" : "items-start", first ? "mt-4" : "mt-[3px]")}>
              {id === newFrom && <p className="mb-3 flex w-full items-center gap-3.5 text-[15px] font-semibold before:h-0.5 before:flex-1 before:bg-field-1 after:h-0.5 after:flex-1 after:bg-field-1">New</p>}
              {!mine && first && <span className="mb-1 pl-[53px] text-sm text-muted-foreground">{from}, {at}</span>}
              <div className="flex max-w-full items-end gap-[11px]">
                {!mine && (last ? <Face name={from} className="size-[38px]" /> : <span className="w-[38px] shrink-0" />)}
                {from === plain ? <p className="max-w-[68ch] py-1 leading-relaxed whitespace-pre-wrap">{words}</p>
                  : <p className={cn("max-w-[min(560px,74vw)] rounded-[20px] px-4 py-2.5 break-words whitespace-pre-wrap", mine ? "bg-field-1 text-field-foreground" : "bg-secondary", last && (mine ? "rounded-br-md" : "rounded-bl-md"))}>{words}</p>}
              </div>
              {mine && last && <span className="mt-1 pr-1 text-sm text-muted-foreground">{at}</span>}
            </div>
          );
        })}
        {writing && <p className="mt-4 text-[15px] text-muted-foreground motion-safe:animate-pulse">{writing} is writing</p>}
        <div ref={end} />
      </div>
      <form className="flex gap-2.5 px-4 pt-1.5 pb-4 md:px-6 md:pb-5" onSubmit={(event) => { event.preventDefault(); if (text.trim()) onSend(text.trim()); setText(""); }}>
        <input value={text} onChange={(event) => setText(event.target.value)} aria-label="Message" placeholder="Write a message" autoComplete="off" className="h-[54px] min-w-0 flex-1 rounded-full bg-secondary px-5 text-[17px] outline-3 outline-transparent focus:bg-border placeholder:text-muted-foreground" />
        <button aria-label="Send" className="grid size-[54px] shrink-0 place-items-center rounded-full bg-field-1 text-field-foreground transition active:scale-90"><ArrowUp className="size-6" strokeWidth={2.6} /></button>
      </form>
    </>
  );
}`,
};

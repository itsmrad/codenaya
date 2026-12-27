import type { Part } from "./part";

export const chatThread: Part = {
  needs: /\b(?:chats?|chat ?rooms?|chat ?bots?|messengers?|messaging|direct messages?|group messages?)\b/i,
  inKits: ["friendly-chat"],
  from: "prompt-kit 5a94966, MIT, © Julien Thibeaut; shadcn/ui a3ba5d4, MIT, © shadcn; shadcn-chatbot-kit fe32b92, MIT, © shadcn, Blazity",
  code: `// src/components/chat-thread.tsx: oldest first; status: "Ana is writing"
// Adapted from prompt-kit, shadcn/ui, shadcn-chatbot-kit (MIT, © Julien Thibeaut, shadcn, Blazity)
type Message = { mine?: boolean; name: string; day: string; time: string; text: string };
export function ChatThread({ messages, status, onSend }: { messages: Message[]; status?: string; onSend(text: string): void }) {
  const [text, setText] = useState(""), [away, setAway] = useState(false), list = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!away) list.current!.scrollTop = 1e9; });
  const send = () => { if (text.trim()) onSend(text); setText(""); setAway(false); };
  return <section className="flex h-[80dvh] flex-col rounded-3xl bg-card p-5 text-lg">
    <div ref={list} role="log" onScroll={({ currentTarget: l }) => setAway(l.scrollHeight - l.scrollTop - l.clientHeight > 50)} className="flex-1 overflow-auto">
      {messages.map((m, i) => {
        const was = messages[i - 1];
        return <div key={i} className={cn("pb-1", m.mine && "text-right")}>
          {m.day !== was?.day && <h3 className="pt-6 text-center text-2xl font-semibold">{m.day}</h3>}
          {(m.day !== was?.day || m.name !== was.name) && <p className="py-2"><b>{m.name}</b> {m.time}</p>}
          <p className={cn("inline-block max-w-5/6 rounded-3xl p-4 text-left wrap-anywhere whitespace-pre-wrap", m.mine ? "bg-primary text-primary-foreground" : "bg-field-1 text-field-foreground")}>{m.text}</p>
        </div>;
      })}
      {status}
    </div>
    {away && <button onClick={() => setAway(false)} className="h-11 underline">Newest</button>}
    <div className="flex items-end gap-2 pt-2">
      <textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} aria-label="Message" className="field-sizing-content max-h-40 flex-1 resize-none rounded-3xl border border-input px-5 py-2" />
      <button onClick={send} className="h-11 rounded-full bg-primary px-6 text-primary-foreground">Send</button>
    </div>
  </section>;
}`,
};

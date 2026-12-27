import type { Part } from "./part";

export const fileDrop: Part = {
  needs: /\b(?:(?:file|document|photo|picture|image|pdf|cv|resume|receipt|csv|video|audio|bulk) ?(?:uploads?|uploaders?|uploading|drop ?zone)|upload(?:s|ing|er)?|drag(?:ging)?(?: and |-and-| ?& ?|\s?n\s?)drop (?:files?|photos?|documents?|pictures?|images?)|drop ?zone|(?:file|email|photo) attachments?|attach (?:a |an |the |your )?(?:files?|photos?|documents?|pictures?|cv|pdf|receipts?))\b/i,
  from: "shadcn/ui 4.24.1, MIT, © 2023 shadcn; MOJ Frontend 13.1.0, MIT, © 2019 Ministry of Justice",
  code: `// src/components/file-drop.tsx: upload sends one file and throws when it fails; kinds are endings: ["pdf", "jpg"]
// Adapted from shadcn/ui (MIT, © shadcn) and MOJ Frontend (MIT, © Ministry of Justice)
const LOOKS: Record<string, [typeof Check, string]> = { Waiting: [Clock, "bg-secondary text-foreground"], Sending: [Loader2, "bg-field-3 motion-safe:animate-spin"], Done: [Check, "bg-field-1"] };
export function FileDrop({ title, kinds, maxMB, upload, onRemove }: { title: string; kinds: string[]; maxMB: number; upload: (file: File) => Promise<unknown>; onRemove: (file: File) => void }) {
  const [items, setItems] = useState<{ file: File; state: string }[]>([]);
  const set = (file: File, state: string) => setItems((all) => all.map((item) => (item.file === file ? { file, state } : item)));
  const check = ({ name, size }: File) => size > maxMB * 1e6 ? "Over " + maxMB + " MB" : kinds.some((kind) => name.toLowerCase().endsWith(kind)) ? "Waiting" : "Wrong kind of file";
  useEffect(() => {
    const next = items.find(({ state }) => state === "Waiting")?.file;
    if (!next || items.some(({ state }) => state === "Sending")) return;
    set(next, "Sending");
    upload(next).then(() => set(next, "Done"), () => set(next, "Not sent"));
  });
  return (
    <div className="grid gap-3">
      <label className="relative grid justify-items-center gap-3 rounded-3xl border-3 border-dashed border-foreground bg-card px-6 py-14 text-center text-lg has-focus-visible:outline-3">
        <Upload className="size-14" />
        <b className="font-display text-4xl font-semibold">{title}</b>
        {kinds.join(", ").toUpperCase()}, up to {maxMB} MB each
        <input type="file" multiple accept={"." + kinds.join(",.")} onChange={({ target }) => { setItems([...items, ...[...target.files!].map((file) => ({ file, state: check(file) }))]); target.value = ""; }} className="absolute inset-0 opacity-0" />
      </label>
      {items.map(({ file, state }, index) => {
        const [Icon, look] = LOOKS[state] ?? [TriangleAlert, "bg-field-2"];
        return (
          <div key={index} className="flex items-center gap-4 border-b border-border py-3">
            <Icon className={cn("size-12 shrink-0 rounded-full p-3 text-field-foreground", look)} />
            <p role="status" className="flex-1"><b className="block text-lg wrap-anywhere">{file.name}</b>{state}</p>
            {state === "Not sent" && <button onClick={() => set(file, "Waiting")} className="h-11 underline">Try again</button>}
            <button aria-label={"Remove " + file.name} onClick={() => { setItems(items.filter((item) => item.file !== file)); onRemove(file); }} className="p-2.5"><X /></button>
          </div>
        );
      })}
    </div>
  );
}`,
};

/** Unsent chat text and pictures, one draft per conversation (and one for a new chat). */

export type ChatDraftImage = {
  uri: string;
  mimeType?: string;
  fileName?: string | null;
  fileSize?: number;
  width: number;
  height: number;
};

export type ChatDraft = { text: string; images: ChatDraftImage[] };

export type LoadedChatDraft = ChatDraft & { missingImages: boolean };

export type ChatDraftIo = {
  read: (key: string) => Promise<string | null>;
  write: (key: string, value: string) => Promise<void>;
  remove: (key: string) => Promise<void>;
  clear: () => Promise<void>;
  exists: (uri: string) => Promise<boolean>;
  keep: (uri: string, key: string) => Promise<string>;
};

/** Writes at most a few times a second while typing. */
export const CHAT_DRAFT_SAVE_MS = 300;

export const EMPTY_CHAT_DRAFT: ChatDraft = { text: "", images: [] };

/** `undefined` conversation: the project has no chat yet. */
export const chatDraftKey = (projectId: string, conversationId: string | undefined) =>
  `${projectId}:${conversationId ?? "new"}`;

const isEmpty = (draft: ChatDraft) => !draft.text && draft.images.length === 0;

const parseDraft = (raw: string | null): ChatDraft => {
  if (!raw) return EMPTY_CHAT_DRAFT;
  try {
    const value = JSON.parse(raw) as { text?: unknown; images?: unknown };
    const text = typeof value.text === "string" ? value.text : "";
    const images = Array.isArray(value.images)
      ? value.images.flatMap((item) => {
          if (!item || typeof item !== "object" || typeof (item as ChatDraftImage).uri !== "string") return [];
          const image = item as ChatDraftImage;
          return [
            {
              uri: image.uri,
              mimeType: typeof image.mimeType === "string" ? image.mimeType : undefined,
              fileName: typeof image.fileName === "string" ? image.fileName : image.fileName === null ? null : undefined,
              fileSize: typeof image.fileSize === "number" ? image.fileSize : undefined,
              width: typeof image.width === "number" ? image.width : 0,
              height: typeof image.height === "number" ? image.height : 0,
            },
          ];
        })
      : [];
    return { text, images };
  } catch {
    return EMPTY_CHAT_DRAFT;
  }
};

const safeName = (key: string) => key.replace(/[^a-zA-Z0-9._-]/g, "_");

const extOf = (uri: string) => {
  const match = uri.match(/\.([a-zA-Z0-9]+)(?:\?|$)/);
  return match ? `.${match[1].toLowerCase()}` : ".jpg";
};

/** Device files: SecureStore cannot hold a long draft (iOS has refused values over ~2048 bytes). */
const deviceIo = (): ChatDraftIo => {
  const dir = async () => {
    const { Directory, Paths } = await import("expo-file-system");
    const folder = new Directory(Paths.document, "chat-drafts");
    if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
    return folder;
  };

  return {
    async read(key) {
      try {
        const { File } = await import("expo-file-system");
        const file = new File(await dir(), `${safeName(key)}.json`);
        return file.exists ? await file.text() : null;
      } catch {
        return memory.get(key) ?? null;
      }
    },
    async write(key, value) {
      memory.set(key, value);
      try {
        const { File } = await import("expo-file-system");
        const file = new File(await dir(), `${safeName(key)}.json`);
        if (!file.exists) file.create();
        await file.write(value);
      } catch {
        // Kept in memory for this session.
      }
    },
    async remove(key) {
      memory.delete(key);
      try {
        const { File } = await import("expo-file-system");
        const folder = await dir();
        const file = new File(folder, `${safeName(key)}.json`);
        if (file.exists) {
          for (const image of parseDraft(await file.text()).images) {
            if (!image.uri.startsWith(folder.uri)) continue;
            const picture = new File(image.uri);
            if (picture.exists) picture.delete();
          }
          file.delete();
        }
      } catch {
        // Already gone from memory.
      }
    },
    async clear() {
      memory.clear();
      try {
        const folder = await dir();
        if (folder.exists) folder.delete();
      } catch {
        // Already gone from memory.
      }
    },
    async exists(uri) {
      try {
        const { File } = await import("expo-file-system");
        return new File(uri).exists;
      } catch {
        return false;
      }
    },
    async keep(uri, key) {
      try {
        const { File } = await import("expo-file-system");
        const folder = await dir();
        if (uri.startsWith(folder.uri)) return uri;
        const source = new File(uri);
        if (!source.exists) return uri;
        const dest = new File(folder, `${safeName(key)}-${Date.now()}-${Math.random().toString(36).slice(2)}${extOf(uri)}`);
        await source.copy(dest);
        return dest.uri;
      } catch {
        return uri;
      }
    },
  };
};

const memory = new Map<string, string>();
let io: ChatDraftIo | undefined;
const getIo = () => (io ??= deviceIo());

/** Tests swap in a fake disk. */
export const setChatDraftIo = (next?: ChatDraftIo) => {
  io = next;
  memory.clear();
  pending.clear();
  if (timer) {
    clearTimeout(timer);
    timer = undefined;
  }
};

const pending = new Map<string, ChatDraft>();
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

export const onClearChatDrafts = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

// shortcut: leftover copies after a picture is removed stay until send or sign-out; delete them on rewrite if drafts pile up.
const writeDraft = async (key: string, draft: ChatDraft) => {
  const disk = getIo();
  if (isEmpty(draft)) {
    await disk.remove(key);
    return;
  }
  const images: ChatDraftImage[] = [];
  for (const image of draft.images) {
    const uri = await disk.keep(image.uri, key);
    if (await disk.exists(uri)) images.push({ ...image, uri });
  }
  const stored = { text: draft.text, images };
  if (isEmpty(stored)) {
    await disk.remove(key);
    return;
  }
  await disk.write(key, JSON.stringify(stored));
};

export const flushChatDrafts = async () => {
  if (timer) {
    clearTimeout(timer);
    timer = undefined;
  }
  const batch = [...pending.entries()];
  pending.clear();
  for (const [key, draft] of batch) await writeDraft(key, draft);
};

const arm = () => {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = undefined;
    void flushChatDrafts();
  }, CHAT_DRAFT_SAVE_MS);
};

export const scheduleChatDraft = (key: string, draft: ChatDraft) => {
  pending.set(key, draft);
  arm();
};

export const saveChatDraftNow = async (key: string, draft: ChatDraft) => {
  pending.set(key, draft);
  await flushChatDrafts();
};

export const clearChatDraft = async (key: string) => {
  pending.delete(key);
  await getIo().remove(key);
};

export const clearAllChatDrafts = async () => {
  pending.clear();
  if (timer) {
    clearTimeout(timer);
    timer = undefined;
  }
  await getIo().clear();
  listeners.forEach((listener) => listener());
};

export const loadChatDraft = async (key: string): Promise<LoadedChatDraft> => {
  await flushChatDrafts();
  const disk = getIo();
  const draft = parseDraft((await disk.read(key)) ?? memory.get(key) ?? null);
  const images: ChatDraftImage[] = [];
  let missingImages = false;
  for (const image of draft.images) {
    if (await disk.exists(image.uri)) images.push(image);
    else missingImages = true;
  }
  if (missingImages) await writeDraft(key, { text: draft.text, images });
  return { text: draft.text, images, missingImages };
};

export const keepChatDraftImages = async (key: string, images: ChatDraftImage[]) => {
  const disk = getIo();
  const kept: ChatDraftImage[] = [];
  for (const image of images) {
    const uri = await disk.keep(image.uri, key);
    kept.push({ ...image, uri });
  }
  return kept;
};

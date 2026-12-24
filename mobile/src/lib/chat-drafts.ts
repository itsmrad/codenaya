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
  /** Deletes the draft JSON only, leaving picture files in place. */
  removeJson: (key: string) => Promise<void>;
  clear: () => Promise<void>;
  exists: (uri: string) => Promise<boolean>;
  keep: (uri: string, key: string) => Promise<string>;
  uriFor: (file: string) => Promise<string>;
  drop: (uri: string) => Promise<void>;
  readOwner: () => Promise<string | null>;
  writeOwner: (userId: string | null) => Promise<void>;
};

/** Trailing wait after a change; continuous typing still saves by CHAT_DRAFT_SAVE_MAX_MS. */
export const CHAT_DRAFT_SAVE_MS = 300;
export const CHAT_DRAFT_SAVE_MAX_MS = 2000;

export const EMPTY_CHAT_DRAFT: ChatDraft = { text: "", images: [] };

/** `undefined` conversation: the project has no chat yet. */
export const chatDraftKey = (projectId: string, conversationId: string | undefined) =>
  `${projectId}:${conversationId ?? "new"}`;

export const isNewChatDraftKey = (key: string) => key.endsWith(":new");

/** Saved draft first, then anything typed before the read ended. */
export const mergeSavedAndTyped = (saved: ChatDraft, typed: ChatDraft): ChatDraft => ({
  text: !saved.text ? typed.text : !typed.text || saved.text === typed.text ? saved.text : `${saved.text}\n${typed.text}`,
  images: [...saved.images, ...typed.images.filter((image) => !saved.images.some((kept) => kept.uri === image.uri))],
});

export const draftImageFile = (uriOrFile: string) => uriOrFile.split(/[/\\]/).pop() || uriOrFile;

const isEmpty = (draft: ChatDraft) => !draft.text && draft.images.length === 0;

type StoredImage = {
  file?: unknown;
  uri?: unknown;
  mimeType?: unknown;
  fileName?: unknown;
  fileSize?: unknown;
  width?: unknown;
  height?: unknown;
};

const parseDraft = (raw: string | null): { text: string; files: { file: string; image: Omit<ChatDraftImage, "uri"> }[] } => {
  if (!raw) return { text: "", files: [] };
  try {
    const value = JSON.parse(raw) as { text?: unknown; images?: unknown };
    const text = typeof value.text === "string" ? value.text : "";
    const files = Array.isArray(value.images)
      ? value.images.flatMap((item) => {
          if (!item || typeof item !== "object") return [];
          const image = item as StoredImage;
          const file =
            typeof image.file === "string"
              ? draftImageFile(image.file)
              : typeof image.uri === "string"
                ? draftImageFile(image.uri)
                : "";
          if (!file) return [];
          return [
            {
              file,
              image: {
                mimeType: typeof image.mimeType === "string" ? image.mimeType : undefined,
                fileName: typeof image.fileName === "string" ? image.fileName : image.fileName === null ? null : undefined,
                fileSize: typeof image.fileSize === "number" ? image.fileSize : undefined,
                width: typeof image.width === "number" ? image.width : 0,
                height: typeof image.height === "number" ? image.height : 0,
              },
            },
          ];
        })
      : [];
    return { text, files };
  } catch {
    return { text: "", files: [] };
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
          for (const stored of parseDraft(await file.text()).files) {
            const picture = new File(folder, stored.file);
            if (picture.exists) picture.delete();
          }
          file.delete();
        }
      } catch {
        // Already gone from memory.
      }
    },
    async removeJson(key) {
      memory.delete(key);
      try {
        const { File } = await import("expo-file-system");
        const file = new File(await dir(), `${safeName(key)}.json`);
        if (file.exists) file.delete();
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
    async uriFor(file) {
      const { File } = await import("expo-file-system");
      return new File(await dir(), draftImageFile(file)).uri;
    },
    async drop(uri) {
      try {
        const { File } = await import("expo-file-system");
        const folder = await dir();
        if (!uri.startsWith(folder.uri)) return;
        const picture = new File(uri);
        if (picture.exists) picture.delete();
      } catch {
        // Already gone.
      }
    },
    async readOwner() {
      try {
        const { File } = await import("expo-file-system");
        const file = new File(await dir(), "owner");
        return file.exists ? await file.text() : null;
      } catch {
        return ownerMemory;
      }
    },
    async writeOwner(userId) {
      ownerMemory = userId;
      try {
        const { File } = await import("expo-file-system");
        const folder = await dir();
        const file = new File(folder, "owner");
        if (!userId) {
          if (file.exists) file.delete();
          return;
        }
        if (!file.exists) file.create();
        await file.write(userId);
      } catch {
        // Kept in memory for this session.
      }
    },
  };
};

const memory = new Map<string, string>();
let ownerMemory: string | null = null;
let io: ChatDraftIo | undefined;
const getIo = () => (io ??= deviceIo());

/** Tests swap in a fake disk. */
export const setChatDraftIo = (next?: ChatDraftIo) => {
  io = next;
  memory.clear();
  ownerMemory = null;
  pending.clear();
  pendingSince = 0;
  lastWrite = 0;
  if (timer) {
    clearTimeout(timer);
    timer = undefined;
  }
};

const pending = new Map<string, ChatDraft>();
let timer: ReturnType<typeof setTimeout> | undefined;
let pendingSince = 0;
let lastWrite = 0;
const listeners = new Set<() => void>();

export const onClearChatDrafts = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const storedImages = (images: ChatDraftImage[]) =>
  images.map((image) => ({
    file: draftImageFile(image.uri),
    mimeType: image.mimeType,
    fileName: image.fileName,
    fileSize: image.fileSize,
    width: image.width,
    height: image.height,
  }));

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
  await disk.write(key, JSON.stringify({ text: stored.text, images: storedImages(stored.images) }));
};

export const flushChatDrafts = async () => {
  if (timer) {
    clearTimeout(timer);
    timer = undefined;
  }
  const batch = [...pending.entries()];
  pending.clear();
  pendingSince = 0;
  lastWrite = Date.now();
  for (const [key, draft] of batch) await writeDraft(key, draft);
};

const arm = () => {
  if (timer) return;
  const waited = pendingSince ? Date.now() - pendingSince : 0;
  const wait = Math.min(CHAT_DRAFT_SAVE_MS, Math.max(0, CHAT_DRAFT_SAVE_MAX_MS - waited));
  timer = setTimeout(() => {
    timer = undefined;
    void flushChatDrafts();
  }, wait);
};

export const scheduleChatDraft = (key: string, draft: ChatDraft) => {
  pending.set(key, draft);
  if (!pendingSince) pendingSince = Date.now();
  if (Date.now() - pendingSince >= CHAT_DRAFT_SAVE_MAX_MS) {
    void flushChatDrafts();
    return;
  }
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
  pendingSince = 0;
  if (timer) {
    clearTimeout(timer);
    timer = undefined;
  }
  await getIo().clear();
  await getIo().writeOwner(null);
  listeners.forEach((listener) => listener());
};

export const loadChatDraft = async (key: string): Promise<LoadedChatDraft> => {
  await flushChatDrafts();
  const disk = getIo();
  const parsed = parseDraft((await disk.read(key)) ?? memory.get(key) ?? null);
  const images: ChatDraftImage[] = [];
  let missingImages = false;
  for (const stored of parsed.files) {
    const uri = await disk.uriFor(stored.file);
    if (await disk.exists(uri)) images.push({ ...stored.image, uri });
    else missingImages = true;
  }
  if (missingImages) await writeDraft(key, { text: parsed.text, images });
  return { text: parsed.text, images, missingImages };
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

export const dropChatDraftImage = async (uri: string) => {
  await getIo().drop(uri);
};

/** Move a new-chat draft onto the conversation created by the first send. */
export const adoptNewChatDraft = async (projectId: string, conversationId: string) => {
  const from = chatDraftKey(projectId, undefined);
  const to = chatDraftKey(projectId, conversationId);
  await flushChatDrafts();
  const disk = getIo();
  const raw = (await disk.read(from)) ?? memory.get(from) ?? null;
  if (!raw) return;
  const existing = (await disk.read(to)) ?? memory.get(to) ?? null;
  if (!existing) await disk.write(to, raw);
  else {
    const saved = await loadChatDraft(to);
    const incoming = await loadChatDraft(from);
    await writeDraft(to, mergeSavedAndTyped(saved, incoming));
  }
  await disk.removeJson(from);
};

/**
 * After a send: which drafts to drop, and whether the open box still belongs
 * to the chat that sent. `adoptedKey` is the conversation a new chat became.
 */
export const afterSuccessfulSend = (
  sentKey: string | undefined,
  currentKey: string | undefined,
  adoptedKey?: string,
) => {
  const keys = sentKey ? [sentKey] : [];
  if (adoptedKey && adoptedKey !== sentKey) keys.push(adoptedKey);
  return {
    keys,
    emptyBox: Boolean(sentKey && (currentKey === sentKey || currentKey === adoptedKey)),
  };
};

/**
 * Clear drafts only on a real sign-out or a different account.
 * Convex `isAuthenticated` can flicker on a bad connection or token refresh.
 */
export const syncChatDraftsAuth = async (auth: {
  isLoaded: boolean;
  isSignedIn: boolean | undefined;
  userId: string | null;
}) => {
  if (!auth.isLoaded) return;
  const disk = getIo();
  if (auth.isSignedIn === false) {
    await clearAllChatDrafts();
    return;
  }
  if (auth.isSignedIn !== true || !auth.userId) return;
  const owner = (await disk.readOwner()) ?? ownerMemory;
  if (owner && owner !== auth.userId) await clearAllChatDrafts();
  await disk.writeOwner(auth.userId);
};

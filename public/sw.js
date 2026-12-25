// Shows alerts about runs while Codenaya is not on screen (ADR 0021).
// It has no fetch handler and no cache on purpose: it can't change how the app or a preview loads.

self.addEventListener("install", () => self.skipWaiting());

const windows = () => self.clients.matchAll({ type: "window", includeUncontrolled: true });

async function show({ title, body, tag, path }) {
  const subscription = await self.registration.pushManager.getSubscription();
  // Safari takes the permission away from a site that receives a push and shows nothing.
  const mustShow = subscription?.endpoint.includes(".push.apple.com/");
  if (!mustShow && (await windows()).some((client) => client.visibilityState === "visible")) return;
  await self.registration.showNotification(title, {
    body,
    tag,
    renotify: true,
    icon: "/apple-icon.png",
    data: { path },
  });
}

async function open(path) {
  if (!/^\/projects\/\w+$/.test(path)) return;
  const tab = (await windows()).find((client) => {
    const { pathname } = new URL(client.url);
    return pathname === path || pathname.startsWith(`${path}/`);
  });
  if (!tab) return self.clients.openWindow(path);
  await tab.focus();
  // Some browsers give the address a tab was opened with, not the one it shows now.
  tab.postMessage({ type: "codenaya:open", path });
}

self.addEventListener("push", (event) => {
  if (event.data) event.waitUntil(show(event.data.json()));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(open(event.notification.data?.path));
});

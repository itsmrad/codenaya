/**
 * Makes an agent machine out of the ordinary preview image (ADR 0026). Runs as root, once per
 * version. A string, so our bundler can't change what is sent.
 */

/** Root's alone, so project code can't change what `agent` or root run. */
export const MACHINE_DIR = "/opt/agent-machine";
/** Below 1024, which only root may hand out: project code can't pose as the terminal while it is down. */
export const TERMINAL_PORT = 700;
/** E2B's own daemon in every sandbox. It starts processes as any user, for whoever has its token. */
const ENVD_PORT = 49983;

/** Asks envd, as project code could, for a process as root and for a file only root can read. */
const ENVD_CHECK = String.raw`
const url = "http://127.0.0.1:" + process.argv[2];
const message = Buffer.from(JSON.stringify({ process: { cmd: "/bin/true", args: [] } }));
const head = Buffer.alloc(5);
head.writeUInt32BE(message.length, 1);
const ask = async (path, init) => {
  try {
    const response = await fetch(url + path, { ...init, signal: AbortSignal.timeout(5000) });
    return String(response.status);
  } catch (error) {
    return error.cause && error.cause.code === "ECONNREFUSED" ? "none" : "unclear";
  }
};
const answers = [
  await ask("/process.Process/Start", {
    method: "POST",
    headers: { "Content-Type": "application/connect+json", "Connect-Protocol-Version": "1", Authorization: "Basic " + btoa("root:") },
    body: Buffer.concat([head, message]),
  }),
  await ask("/files?username=root&path=/etc/shadow", {}),
];
if (answers.every((answer) => answer === "none")) process.exit(3);
if (!answers.every((answer) => answer === "401")) { console.error("envd answered " + answers.join(" and ")); process.exit(1); }
`;

/** VERSION: what to record when done. NEEDS_ENVD: "1" where a missing envd is a failure too. */
export const SETUP_SCRIPT = String.raw`#!/bin/bash
set -euo pipefail
umask 022
export HOME=/root PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
cd ${MACHINE_DIR}
exec 9>lock
flock 9
[ "$(cat version 2>/dev/null)" != "$VERSION" ] || exit 0
rm -f version

# An older version's terminal, before its files go. And project code, which could swap a file for a link while root walks the disk.
pkill -KILL -u agent,user || true

# Project code runs as "user", Claude Code as "agent".
id -u user >/dev/null 2>&1 || useradd -m -s /bin/bash user
id -u agent >/dev/null 2>&1 || useradd -M -d /home/agent -s /bin/bash agent
usermod -G "" user
usermod -G "" agent

# E2B gives "user" sudo without a password, root an empty one, and everyone /usr/local, where Node is.
passwd -l root >/dev/null
passwd -l user >/dev/null
passwd -l agent >/dev/null
sed -i '/^user[[:space:]]/d' /etc/sudoers 2>/dev/null || true
find / -xdev -type f -perm /6000 -exec chmod ug-s {} +
# File capabilities give the same power without those bits. The image has no setcap, but it has Python.
find / -xdev -type f -print0 | python3 -c '
import os, sys
for path in sys.stdin.buffer.read().split(b"\0")[:-1]:
    try:
        if "security.capability" in os.listxattr(path): os.removexattr(path, "security.capability")
    except FileNotFoundError: pass
'
pkill -KILL -x sshd || true
rm -f /usr/sbin/sshd
chown -R root:root /usr/local ${MACHINE_DIR}
chmod -R go-w /usr/local ${MACHINE_DIR}
# E2B's image leaves some of root's files, /etc/inittab for one, open to all.
find / -xdev -type f -user root -perm /022 -exec chmod go-w {} +
mkdir -p /etc/sysctl.d
echo 'net.ipv4.ip_unprivileged_port_start=1024' > /etc/sysctl.d/90-agent-machine.conf
sysctl -qw net.ipv4.ip_unprivileged_port_start=1024 2>/dev/null || true

# Exact versions and hashes from the lockfile, and nothing of theirs runs while installing.
(cd recipe && npm ci --ignore-scripts --omit=dev --no-audit --no-fund --loglevel=error --cache "$PWD/.cache" && rm -rf .cache)
case "$(uname -m)" in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) echo "no Claude Code for $(uname -m)" >&2; exit 1 ;; esac
ln -sfn "recipe/node_modules/@anthropic-ai/claude-agent-sdk-linux-$arch/claude" claude
test -x claude

install -d -o agent -g agent -m 700 /home/agent
runuser -u agent -- mkdir -p -m 700 /home/agent/tmp

# Everything below must fail for project code. One that works means this machine can't keep a login.
runuser -u agent -- sh -c 'umask 077; echo check > /home/agent/.check'
as_user() { (cd / && runuser -u user -- env -i PATH="$PATH" HOME=/home/user "$@" </dev/null >/dev/null 2>&1); }
# So that none of them fails only because nothing runs as "user".
as_user node -e 0
while IFS= read -r attempt; do
  if as_user bash -c "$attempt"; then echo "project code can: $attempt" >&2; exit 1; fi
done <<'ATTEMPTS'
cat /home/agent/.check
ls /home/agent
sudo -n true
su root -c true
su agent -c true
ssh -o BatchMode=no -o StrictHostKeyChecking=no -o ConnectTimeout=3 root@127.0.0.1 true
test -w /usr/local/bin
test -w "$(readlink -f "$(command -v node)")"
test -w ${MACHINE_DIR}
test -w ${MACHINE_DIR}/recipe
node -e 'require("net").createServer().on("error", () => process.exit(1)).listen(${TERMINAL_PORT}, () => process.exit(0))'
ATTEMPTS
rm -f /home/agent/.check

cat > envd-check.mjs <<'CHECK'
${ENVD_CHECK}
CHECK
status=0
(cd / && runuser -u user -- env -i PATH="$PATH" node ${MACHINE_DIR}/envd-check.mjs ${ENVD_PORT} </dev/null) || status=$?
case "$status:$NEEDS_ENVD" in
  0:*) echo "envd check: passed" ;;
  3:0) echo "envd check: not run, there is no envd here" ;;
  *) echo "envd check: failed" >&2; exit 1 ;;
esac

echo "$VERSION" > version
`;

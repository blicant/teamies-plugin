// A terminal can disconnect from a running Codex server without SessionEnd.
// A clean process exit is different from a killed process. Optional native
// exit notifications block in the OS, with no timer or network traffic.
// Node can't watch the exit status of a process it didn't start.
import { spawn } from "node:child_process";

const watch = String.raw`
import os, select, sys
pid = int(sys.argv[1])
if sys.platform == "linux":
    import fcntl, struct
    fd = os.pidfd_open(pid)
    # Linux pidfd.h: PIDFD_GET_INFO, version 0, PIDFD_INFO_EXIT.
    data = bytearray(64)
    struct.pack_into("Q", data, 0, 8)
    fcntl.ioctl(fd, 0xc040ff0b, data)
    print("ready", flush=True)
    # A zombie is readable before exit information is available.
    poll = select.poll()
    poll.register(fd, select.POLLHUP)
    poll.poll()
    struct.pack_into("Q", data, 0, 8)
    fcntl.ioctl(fd, 0xc040ff0b, data)
    known = struct.unpack_from("Q", data)[0] & 8
    clean = known and struct.unpack_from("i", data, 60)[0] == 0
elif sys.platform == "darwin":
    queue = select.kqueue()
    status = 0x04000000  # NOTE_EXITSTATUS
    event = select.kevent(pid, filter=select.KQ_FILTER_PROC,
        flags=select.KQ_EV_ADD | select.KQ_EV_ONESHOT,
        fflags=select.KQ_NOTE_EXIT | status)
    queue.control([event], 0)
    print("ready", flush=True)
    result = queue.control(None, 1)[0]
    clean = result.fflags & status and result.data == 0
else:
    clean = False
sys.exit(0 if clean else 1)
`;

export function watchWindow(pid, closed) {
  if (!pid || !["linux", "darwin"].includes(process.platform)) return;
  let ready = false;
  const child = spawn("python3", ["-I", "-S", "-c", watch, String(pid)], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  child.stdout.once("data", () => { ready = true; });
  child.once("error", () => {});
  child.once("close", (code) => {
    if (ready) closed(code === 0);
  });
  process.once("exit", () => child.kill());
  return child;
}

#!/usr/bin/env python3
"""PTY bridge for Codex Termux UI (no dependencies beyond python3 stdlib).

Usage: terminal-pty.py <cols> <rows> <shell>
stdin/stdout carry raw terminal bytes. fd 3 receives "cols rows" lines to resize.
"""
import fcntl, os, pty, select, signal, struct, sys, termios

cols = int(sys.argv[1]) if len(sys.argv) > 1 else 80
rows = int(sys.argv[2]) if len(sys.argv) > 2 else 24
shell = sys.argv[3] if len(sys.argv) > 3 else os.environ.get("SHELL", "bash")

pid, master = pty.fork()
if pid == 0:
    os.environ["TERM"] = "xterm-256color"
    os.execvp(shell, [shell])

def set_winsize(c, r):
    fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("HHHH", r, c, 0, 0))
    os.kill(pid, signal.SIGWINCH)

set_winsize(cols, rows)
resize_fd = 3
try:
    os.set_blocking(resize_fd, False)
except OSError:
    resize_fd = -1
buf = b""
while True:
    fds = [0, master] + ([resize_fd] if resize_fd >= 0 else [])
    try:
        ready, _, _ = select.select(fds, [], [], 1.0)
    except (OSError, select.error):
        break
    if master in ready:
        try:
            data = os.read(master, 65536)
        except OSError:
            break
        if not data:
            break
        os.write(1, data)
    if 0 in ready:
        data = os.read(0, 65536)
        if not data:
            break
        os.write(master, data)
    if resize_fd >= 0 and resize_fd in ready:
        try:
            buf += os.read(resize_fd, 4096)
        except OSError:
            resize_fd = -1
            continue
        while b"\n" in buf:
            line, buf = buf.split(b"\n", 1)
            parts = line.split()
            if len(parts) == 2:
                try:
                    set_winsize(int(parts[0]), int(parts[1]))
                except (ValueError, OSError):
                    pass
    # reap child if it exited
    done, _ = os.waitpid(pid, os.WNOHANG)
    if done:
        break
try:
    os.kill(pid, signal.SIGHUP)
except OSError:
    pass

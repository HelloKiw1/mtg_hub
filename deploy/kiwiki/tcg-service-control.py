"""runit TERM hook: stop the TCG Node child instead of its PRoot tracer."""
import argparse
import json
import os
from pathlib import Path
import signal
from typing import NamedTuple

NODE = '/root/tcg/node/bin/node'
SERVER = '/root/tcg/server.mjs'


class Process(NamedTuple):
    pid: int
    parent: int
    started: int
    args: tuple


def read_process(pid, proc=Path('/proc')):
    try:
        path = proc / str(pid)
        fields = (path / 'stat').read_text().rsplit(') ', 1)[1].split()
        args = tuple(part.decode() for part in (path / 'cmdline').read_bytes().split(b'\0') if part)
        return Process(pid, int(fields[1]), int(fields[19]), args)
    except (OSError, ValueError, IndexError, UnicodeError):
        return None


def descendants(pid, processes):
    result = []
    for process in processes.values():
        parent = process.parent
        visited = {process.pid}
        while parent and parent not in visited:
            if parent == pid:
                result.append(process)
                break
            visited.add(parent)
            ancestor = processes.get(parent)
            parent = ancestor.parent if ancestor else 0
    return result


def service_pid(argument=None, pid_file=None):
    # Termux runit 2.3.1 invokes control hooks without the PID argument.
    # Newer runsv also supports passing it directly.
    if argument is not None:
        return argument
    try:
        path = pid_file or Path(__file__).resolve().parent / 'supervised/tcg-api/supervise/pid'
        return int(path.read_text().strip())
    except (OSError, ValueError):
        return 0


def terminate(service_pid, proc=Path('/proc'), dry_run=False):
    if service_pid <= 1:
        return 1
    root = read_process(service_pid, proc)
    if not root or not root.args or Path(root.args[0]).name != 'proot' or SERVER not in ' '.join(root.args):
        return 1
    processes = {}
    for path in proc.iterdir():
        if path.name.isdigit():
            process = read_process(int(path.name), proc)
            if process:
                processes[process.pid] = process
    targets = [process for process in descendants(service_pid, processes) if process.args == (NODE, SERVER)]
    handled = False
    for target in targets:
        # Recheck identities so a reused PID cannot target another process.
        if read_process(service_pid, proc) != root or read_process(target.pid, proc) != target:
            continue
        if not dry_run:
            try:
                os.kill(target.pid, signal.SIGTERM)
            except ProcessLookupError:
                continue
        handled = True
    if dry_run:
        print(json.dumps({'service_pid': service_pid, 'node_pids': [process.pid for process in targets], 'handled': handled}))
    # A zero exit tells runsv that TERM has been handled. Other services and the
    # PRoot supervisor are untouched; PRoot exits when its Node child exits.
    return 0 if handled else 1


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('pid', type=int, nargs='?')
    parser.add_argument('--dry-run', action='store_true')
    options = parser.parse_args()
    raise SystemExit(terminate(service_pid(options.pid), dry_run=options.dry_run))

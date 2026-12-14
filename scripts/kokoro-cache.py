"""Encode one caller-cleared question. Never pass student recordings or responses."""
import fcntl
import json
import os
from pathlib import Path
import runpy
import stat
import subprocess
import sys


def main():
    api = runpy.run_path(str(Path(__file__).with_name('kokoro-questions.py')))
    require = api['require']
    runtime, path = map(Path, sys.argv[1:])
    require(path.suffix == '.mp3', 'MP3 destination required')
    job = json.load(sys.stdin)
    require(type(job['speakers']) is int, 'Invalid speaker count')
    q = job['question']
    turns, voices, bounds = api['transcript_plan'](job)
    path.parent.mkdir(parents=True, exist_ok=True)
    # Keep a stable lock inode for waiters even after the publishing process exits.
    lock = os.open(str(path) + '.lock', os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX)
        try:
            info = path.lstat()
        except FileNotFoundError:
            api['encode_question'](runtime, path, q, turns, voices, bounds)
            return
        require(stat.S_ISREG(info.st_mode) and info.st_size > 1000, 'Invalid destination')
        subprocess.run(['ffmpeg', '-v', 'error', '-xerror', '-f', 'mp3', '-i',
                        str(path.resolve()), '-map', '0:a:0', '-f', 'null', '-'], check=True)
    finally:
        os.close(lock)


if __name__ == '__main__':
    # Third-party libraries and codecs may echo paths or input. Exit status only.
    with open(os.devnull, 'w') as sink:
        os.dup2(sink.fileno(), 1)
        os.dup2(sink.fileno(), 2)
    main()

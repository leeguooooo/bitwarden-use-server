"""Read the PTY through EOF, including output after the last expected prompt."""
import errno
import os
import select
import time


def finish(proc, reader, limit=5):
    deadline = time.monotonic() + limit
    tail = bytearray()
    eof = False
    while True:
        result = proc.poll()
        if eof and result is not None:
            return result, bytes(tail)
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            # Never print argv, expected values or captured credentials.
            raise TimeoutError(f'CLI did not finish: exited={result is not None} eof={eof} trailing_bytes={len(tail)}')
        if eof:
            time.sleep(min(remaining, .02))
            continue
        if not select.select([reader], [], [], min(remaining, .05))[0]:
            continue
        try:
            data = os.read(reader, 4096)
        except OSError as error:
            if error.errno != errno.EIO:
                raise
            data = b''
        if not data:
            eof = True
        else:
            tail.extend(data)
            if len(tail) > 1024 * 1024:
                raise ValueError('unexpectedly large terminal output')

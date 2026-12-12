"""Start the packaged Linux app with temporary preferences and verify a real thumbnail."""
import base64
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

binary = Path(sys.argv[1]).resolve()
with tempfile.TemporaryDirectory(prefix='photography-package-') as directory:
    home = Path(directory)
    photos = home / 'photos'
    photos.mkdir()
    # A tiny PNG, independent of the project's development dependencies.
    (photos / 'sample.png').write_bytes(base64.b64decode(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='))
    config = home / 'config' / '摄影素材管理'
    config.mkdir(parents=True)
    (config / 'preferences.json').write_text(json.dumps({
        'lastWorkspace': 'browser', 'theme': 'dark',
        'browser': {'root': str(photos), 'currentDirectory': str(photos), 'sortField': 'name', 'sortDirection': 'asc'},
        'reconcile': {'extensionsA': ['JPG'], 'extensionsB': ['RW2']},
        'duplicates': {'extensions': ['JPG'], 'includeHidden': False},
        'importer': {'includeHidden': False}, 'sidecarExtensions': ['XMP'],
    }))
    env = dict(os.environ, HOME=directory, XDG_CONFIG_HOME=str(config.parent),
               XDG_DATA_HOME=str(home / 'data'), XDG_CACHE_HOME=str(home / 'cache'))
    env.pop('NODE_PATH', None)
    process = subprocess.Popen([binary, '--ozone-platform=x11', '--disable-gpu'], env=env, cwd=home)
    try:
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            if process.poll() is not None:
                raise RuntimeError(f'Packaged app exited early ({process.returncode})')
            if any(p.read_bytes().startswith(b'\xff\xd8') for p in (config / 'thumbnail-cache').glob('*.jpg')):
                print('Packaged app rendered the sample PNG as a JPEG thumbnail.')
                break
            time.sleep(.2)
        else:
            raise TimeoutError('No JPEG thumbnail from the packaged app')
    finally:
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=10)

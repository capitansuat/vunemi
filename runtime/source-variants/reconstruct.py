#!/usr/bin/env python3
"""Reproduce vendor commits in disposable Git databases, never a source worktree.

Only pinned text blobs, tree metadata and published Electron patches are read.
Optional bundles contain deltas against upstream; omitted fixture blobs are not
read or included. No network, checkout, sync, build, or source ref/index mutation.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile

RUNTIME = Path(__file__).resolve().parents[1]


def run(argv, *, env=None, data=None):
    return subprocess.run(argv, input=data, env=env, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, check=True).stdout


def require(condition, message):
    if not condition:
        raise ValueError(message)


def reconstruct(root, descriptor, base, *, patches=None, output=None):
    source = root / descriptor['repoPath']
    objects = Path(run(['git', '-C', str(source), 'rev-parse',
                        '--git-path', 'objects']).decode().strip())
    if not objects.is_absolute():
        objects = source / objects
    objects = objects.resolve(strict=True)
    meta = descriptor['commitMetadata']
    with tempfile.TemporaryDirectory(prefix='vunemi-source-reproduction-') as tmp:
        database = Path(tmp) / 'repo.git'
        run(['git', 'init', '--bare', str(database)])
        (database / 'objects/info/alternates').write_text(str(objects) + '\n')
        # Isolate global Git configuration, signing, replacement refs and index.
        env = dict(os.environ, GIT_CONFIG_GLOBAL=os.devnull,
                   GIT_CONFIG_NOSYSTEM='1', GIT_NO_REPLACE_OBJECTS='1',
                   GIT_AUTHOR_NAME=meta['authorName'], GIT_AUTHOR_EMAIL=meta['authorEmail'],
                   GIT_COMMITTER_NAME=meta['authorName'], GIT_COMMITTER_EMAIL=meta['authorEmail'],
                   GIT_AUTHOR_DATE=meta['date'], GIT_COMMITTER_DATE=meta['date'])
        for key in ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY',
                    'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_CONFIG_COUNT']:
            env.pop(key, None)
        empty_worktree = Path(tmp) / 'empty-worktree'
        empty_worktree.mkdir()
        env['GIT_WORK_TREE'] = str(empty_worktree)

        def git(*args, data=None):
            return run(['git', '--git-dir', str(database), *args], env=env, data=data)

        git('read-tree', base)  # Metadata only, no -u and no checkout.
        if patches is not None:
            queue = RUNTIME / 'patches/electron'
            require((queue / '.patches').read_text() == ''.join(p['name'] + '\n' for p in patches),
                    'Electron queue differs from manifest')
            for patch in patches:
                require(Path(patch['name']).name == patch['name'], 'Invalid patch basename')
                data = (queue / patch['name']).read_bytes()
                require(hashlib.sha256(data).hexdigest() == patch['sha256'], 'Patch hash mismatch')
                git('apply', '--cached', '--whitespace=nowarn', '-', data=data)
        else:
            git('update-index', '--force-remove', '--', *descriptor['deleted'])
            edits = descriptor['textEdits']
            for name in dict.fromkeys(edit['path'] for edit in edits):
                group = [edit for edit in edits if edit['path'] == name]
                entry = git('ls-tree', '-z', base, '--', name).decode()
                require(entry == '100644 blob ' + group[0]['beforeBlob'] + '\t' + name + '\0',
                        'Text path/base blob mismatch: ' + name)
                text = git('cat-file', 'blob', group[0]['beforeBlob'])
                for edit in group:
                    require(edit['beforeBlob'] == group[0]['beforeBlob'] and
                            edit['afterBlob'] == group[0]['afterBlob'], 'Inconsistent text edit hashes')
                    removal = edit['removedText'].encode()
                    require(text.count(removal) == edit.get('occurrences', 1),
                            'Exact removal count mismatch: ' + name)
                    text = text.replace(removal, b'')
                blob = git('hash-object', '-w', '--stdin', data=text).decode().strip()
                require(blob == group[0]['afterBlob'], 'Result blob mismatch: ' + name)
                git('update-index', '--cacheinfo', '100644', blob, name)
            for link in descriptor.get('dependencyGitlinks', []):
                entry = git('ls-tree', '-z', base, '--', link['path']).decode()
                require(entry == '160000 commit ' + link['beforeCommit'] + '\t' + link['path'] + '\0',
                        'Upstream gitlink mismatch')
                git('update-index', '--cacheinfo', '160000', link['afterCommit'], link['path'])
        tree = git('write-tree').decode().strip()
        commit = git('commit-tree', tree, '-p', base, data=meta['message'].encode()).decode().strip()
        require(commit == descriptor['commit'], 'Reconstructed commit mismatch: ' + descriptor['repoPath'])
        if output is not None:
            # Publish only the new commit/tree/text delta. The recipient supplies base.
            git('update-ref', 'refs/heads/vunemi-variant', commit)
            destination = output / (descriptor['repoPath'].replace('/', '-') + '.bundle')
            require(not destination.exists(), 'Refusing to overwrite bundle')
            git('bundle', 'create', str(destination), 'refs/heads/vunemi-variant', '^' + base)
        print(descriptor['repoPath'] + ' ' + commit)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, required=True, help='Existing pinned upstream repositories')
    parser.add_argument('--bundles', type=Path, help='New directory for portable incremental Git bundles')
    args = parser.parse_args()
    root = args.root.resolve(strict=True)
    output = args.bundles.resolve() if args.bundles else None
    if output is not None:
        output.mkdir(parents=True, exist_ok=False)
    manifest = json.loads((RUNTIME / 'manifest.json').read_text())
    for component in manifest['componentVariants']:
        reconstruct(root, component, component['upstreamCommit'], output=output)
    variant = manifest['chromium']['sourceVariant']
    descriptor = dict(variant, repoPath='src', textEdits=[{
        'path': variant['fileList']['path'], 'beforeBlob': variant['fileListBeforeBlob'],
        'afterBlob': variant['fileListAfterBlob'],
        'removedText': variant['fileList']['removedLine'] + '\n'}])
    reconstruct(root, descriptor, variant['parent'], output=output)
    electron = manifest['electron']['sourceVariant']
    descriptor = dict(electron, repoPath='src/electron', commitMetadata=json.loads(
        (RUNTIME / 'source-variants/electron-commit.json').read_text()))
    reconstruct(root, descriptor, electron['upstreamCommit'], patches=electron['patches'], output=output)


if __name__ == '__main__':
    main()

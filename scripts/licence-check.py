#!/usr/bin/env python3
"""Licence check for the repo (standard library only).

Material without a proven licence must not slip unnoticed into the repo. The check runs on
a folder (licence-check.py --root <folder>). The records live in scripts/provenance.json
(outside assets/, so that the build does not ship them to the website). It has three lists:
  "assets"  one record per shipped file: path, sha256, source, licence, confirmed, licence_file
  "python"  one record per third-party Python module: module, package, source, licence (checked whether imported or not)
  "text"    third-party material inside text files, by kind (see below). An exception has a kind, a path and a
            reason. A record has a kind, source, licence, confirmed and a path (min-file, external-ref,
            foreign-header) or "items" (inline-svg, data-uri): [{"sha256": <hash>, "paths": [<file>, ...]}].
            An exception or record that matches nothing is an error.

What it checks, on every file of the folder (only the .git folder at the root is skipped, and reported):
  - every asset (images, fonts, sounds, video, models incl. text model formats such as .stl, .step, .lottie,
    wasm, PDF, archives, anything under assets/vendor/, any file with binary content, caches and build folders
    at any depth) has a record; checksum, licence on the allow list, licence_file present
  - the logo licence (LicenseRef-OpenDarts-Logo) is valid only in "assets" records of the files in LOGO_PATHS, with
    LICENSE-logo.txt as licence_file; everywhere else it is refused
  - "confirmed": true with licence "UNCONFIRMED" is always a failure; a confirmed third-party record (licence other
    than the project's own) needs a licence_file; a licence_file is a text file inside the root, named like a
    licence text (LICENSE, LIZENZ, COPYING, NOTICE), and never covers an image
  - every third-party package of package-lock.json has an allowed licence; every dependency of package.json is in
    the lockfile; a lockfile without "packages" is rejected
  - every Python file (.py, or a python shebang) and requirements*.txt / requirements/*.txt: static imports and
    importlib.import_module("literal") / __import__("literal") of third-party modules need a "python" record. A
    module counts as local only where Python can find it for the importing file: a .py file or a folder with .py
    files in the file's own folder, or in the folders of EXTRA_SEARCH (tests/ imports from api/ and scripts/, scripts/ and tools/ from api/). Same-named folders elsewhere (docs/numpy) hide nothing.
  - third-party material in text files needs a "text" record or exception, kinds: foreign-header (a foreign
    copyright, licence or banner notice in the first 40 lines; only a line naming OpenDarts itself as the
    holder, and the project's own licence, are exempt), min-file (*.min.*), external-ref (script, style, font or image loaded from
    outside opendarts.eu: tags, CSS url()/@import, import from/import()/importScripts()/.src =), and, by content
    hash, inline-svg (the normalised, whole <svg> element, nested or unclosed ones included) and data-uri (the normalised image, font or audio data URI
    with content after the comma). An unknown hash, and a listed hash or path that is gone, is a WARNING, a failure with --release.
    `--hashes` prints the hashes of the tree as "items" for the records, so upkeep is one command.
Records with "confirmed": false are reported as UNCONFIRMED: a warning normally, a failure with --release.

Limits: copied code without a header cannot be recognised; neither can dynamic imports with computed names or
renamed import_module aliases (from importlib import import_module as load), elements created by script, and
base64 text that is not written as a data URI. The line "skipped: ..." lists what was not looked into.
  - A hash proves the text of an element is unchanged, not who drew it; the origin stays with the record.
  - This script checks a licence file for existence, name and content, not for being the right licence text.
  - A foreign notice is found in the first 40 lines only; JSON files have no header check.
  - A python record is matched to imports by module name (or a requirement of that name), not by the package behind it.
  - A foreign-header record or exception covers the whole file, also notices added to it later.
  - Inline SVG is looked for only in .html, .htm, .js, .mjs and .css files.
  - External references made by setAttribute, .href =, fetch or a template string are not seen.
  - Mixed or unusual notices ("OpenDarts and Foo Inc.", "Copyright: 2019 Foo", "Based on Foo ... MIT") can slip through.
  - This script does not read pyproject.toml, and data URIs of other MIME types than image, font and audio are not seen.
  - A lone "<svg>" word in a comment opens an element that runs on to the end of the file (noisy, not unsafe).
  - Elements are read from the file text; markup built by script or split over strings is not seen.

  python3 -I scripts/licence-check.py --root <folder> [--release | --hashes]

Exit 0 = ok, 1 = finding, 2 = broken input (records, lockfile or a Python file unreadable or malformed).
"""
import argparse
import ast
import hashlib
import json
import os
import re
import sys
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

RECORDS = 'scripts/provenance.json'
OWN_LICENCE = 'AGPL-3.0-or-later'
ALLOWED = {'MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', 'OFL-1.1', OWN_LICENCE,
           'HPND', 'MIT-CMU'}  # HPND and MIT-CMU: the licence of Pillow (named MIT-CMU in current releases)
UNCONFIRMED_LICENCE = 'UNCONFIRMED'
LICENCE_PART = re.compile(r'\(|\)|[^\s()]+')
LICENCE_OPERATORS = {')', 'AND', 'OR', 'WITH'}
MAX_LICENCE_PARTS = 200
# Name and logo stay reserved (terms in LICENSE-logo.txt). The licence is valid only for these files, in "assets" records.
LOGO_LICENCE = 'LicenseRef-OpenDarts-Logo'
LOGO_LICENCE_FILE = 'LICENSE-logo.txt'
LOGO_PATHS = frozenset({
    'apple-touch-icon.png', 'assets/OpenDarts-Logo-512px.png', 'assets/OpenDarts-Logo.svg', 'assets/apple-touch-icon.png',
    'assets/favicon-quadrat.svg', 'assets/favicon.svg', 'docs/logo-dark.svg', 'docs/logo-light.svg',
    'favicon-192.png', 'favicon-48.png', 'favicon-96.png', 'favicon.ico', 'icon-512.png',
})
ASSET_SUFFIXES = {
    '.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.svg', '.bmp', '.avif', '.tif', '.tiff',
    '.woff', '.woff2', '.ttf', '.otf', '.eot',
    '.mp3', '.ogg', '.wav', '.flac', '.m4a', '.opus', '.mp4', '.webm', '.mov',
    '.glb', '.gltf', '.obj', '.fbx', '.wasm', '.pdf', '.zip', '.gz', '.tgz', '.tar', '.7z', '.bz2', '.xz',
    '.stl', '.step', '.stp', '.lottie', '.dxf', '.scad', '.3mf', '.iges', '.igs', '.dae', '.ply', '.usd', '.usda',
    '.usdz', '.blend',
}
HASHED_KINDS = {'inline-svg', 'data-uri'}
TEXT_KINDS = HASHED_KINDS | {'foreign-header', 'min-file', 'external-ref'}
FIELD_TYPES = {
    'assets': {'path': str, 'sha256': str, 'source': str, 'licence': str, 'licence_file': str, 'confirmed': bool},
    'python': {'module': str, 'package': str, 'source': str, 'licence': str},
    'text': {'kind': str, 'path': str, 'reason': str, 'source': str, 'licence': str, 'licence_file': str,
             'confirmed': bool, 'items': list},
}
REQUIRED = {'python': ('module',)}  # the other lists report a missing field as a finding
TYPE_NAMES = {str: 'a string', bool: 'true or false', list: 'a list'}
WEB_SUFFIXES = {'.html', '.htm', '.js', '.mjs', '.css', '.svg', '.webmanifest', '.py'}
MARKUP_SUFFIXES = {'.html', '.htm', '.js', '.mjs', '.css'}
HEADER_LINES = 40
LICENCE_TEXT_NAME = re.compile(r'(?:LICENSE|LIZENZ|COPYING|NOTICE)\b', re.I)
LICENCE_TEXT_SUFFIXES = {'', '.txt', '.md'}
# Folders besides its own that a file finds on sys.path: tests/ import from api/ and scripts/, scripts/ and tools/ from api/.
EXTRA_SEARCH = (('tests', ('api', 'scripts')), ('scripts', ('api',)), ('tools', ('api',)))

OWN_NOTICE = re.compile(
    r'SPDX-License-Identifier:\s*AGPL-3\.0-or-later\b'
    r'|/\*!\s*OpenDarts(?:\s+(?:contributors|authors))?\s*\*/'
    r'|(?:Copyright[ \t]*(?:\(c\)|©)?|©)[0-9, \t-]{0,24}OpenDarts\b(?:\s+(?:contributors|authors))?'
    r'|(?:licen[sc]ed under (?:the )?)?(?:(?:GNU )?Affero General Public Licen[sc]e(?:,? version 3 or later)?|AGPL(?:-|--)3\.0(?:-|--)or(?:-|--)later)', re.I)
FOREIGN_NOTICE = re.compile(
    r'/\*!|@license|@preserve|permission is hereby granted|all rights reserved|(?:licen[sc]ed|released) under(?: the)? (?-i:[A-Z0-9])'
    r'|©|(?<![\w)])\(c\)\s*(?:\d{4}|(?-i:[A-Z][a-z]))|\bcopyright\s*(?:\(c\)|\d{4})|SPDX-License-Identifier:'
    r'|\b(?:MIT|ISC|Apache|BSD|Mozilla Public|Creative Commons)\s+Licen[sc]e\b|\bBSD-[23]-Clause\b|\bUnlicense\b'
    r'|\b[AL]?GPL\b|GNU (?:Affero |Lesser |Library )?General Public Licen[sc]e|\bMPL-?\d|\bCC[ -]BY|\bCC0\b', re.I)
COPYRIGHT_NAME = re.compile(r'\bCopyright\s+(?:\(c\)\s*|©\s*)?[A-Z0-9]')
# After the slashes: our own domain (and its subdomains) is not an external source.
NOT_OWN_HOST = r'(?!(?:[\w-]+\.)*opendarts\.eu(?::\d+)?(?:[/?#"\'`<>)\s]|$))'  # the host must end here: "opendarts.eu@evil.test" is foreign
SLASHES = r'(?:https?:)?//(?=[\w$\[-])' + NOT_OWN_HOST
DATA_URI_START = re.compile(r'data:(?:image|font|audio|application/(?:x-)?font)(?:(?!data:)[^"\'`<>),])*,', re.I)  # stops at the next "data:": without that the run time is quadratic
MAX_BLANKS_BEFORE = 1000
DATA_URI_BARE_END = re.compile(r'[^"\'`<>)\s]*')
SVG_TAG = re.compile(r'<svg\b(?:(?!<svg\b)[^>])*>|</svg\s*>', re.I)  # stops at the next tag of the same name: linear run time
LOADING_NAMES = r'(?:script|link|img|source|video|audio|iframe|image|use|embed|track)\b'
LOADING_TAG = re.compile(r'<(?=' + LOADING_NAMES + r')(\w+)((?:(?!<' + LOADING_NAMES + r')[^>])*)>', re.I)
LOADING_REL = re.compile(r'\brel\s*=\s*["\']?[^"\'>]*\b(?:stylesheet|preload|prefetch|modulepreload|icon)', re.I)
EXTERNAL_URL = re.compile(r'\b(?:src|href|xlink:href|srcset|poster)\s*=\s*["\']?\s*' + SLASHES, re.I)
CSS_EXTERNAL = re.compile(r'url\(\s*["\']?\s*' + SLASHES + r'|@import\s+(?:url\(\s*)?["\']?\s*' + SLASHES, re.I)
JS_EXTERNAL = re.compile(
    r'\bfrom\s*["\']' + SLASHES + r'|\bimport\s*\(?\s*["\']' + SLASHES + r'|\bimportScripts\s*\(\s*["\']' + SLASHES
    + r'|\.src\s*=\s*["\']' + SLASHES, re.I)
REQUIREMENT_NAME = re.compile(r'[A-Za-z0-9][A-Za-z0-9._-]*')
ADD_ASSET_RECORD = 'add an "assets" record (path, sha256, source, licence) to ' + RECORDS
ADD_PYTHON_RECORD = 'add a "python" record (module, package, source, licence) to ' + RECORDS
ADD_TEXT_RECORD = 'add a "text" record with a path and a source and licence, or an exception with a path and a reason, to ' + RECORDS


class BrokenInput(Exception):
    pass


@dataclass
class Report:
    counts: str
    found: list
    unknown: list
    unconfirmed: list
    skipped: str


class Tree:
    """Every file of the folder except the .git folder at the root, found by one walk."""

    def __init__(self, root):
        self.root = root
        self.files, self.symlinks, self.skipped = {}, [], Counter()
        self._walk()
        self.files = dict(sorted(self.files.items()))

    def _walk(self):
        for folder, dirs, names in os.walk(self.root, onerror=self._unreadable):
            base = Path(folder)
            if base == self.root:
                self._skip_git(dirs, names)
            linked = [n for n in dirs + names if (base / n).is_symlink()]
            self.symlinks += [(base / n).relative_to(self.root).as_posix() for n in linked]
            dirs[:] = [d for d in dirs if d not in linked]
            for name in names:
                if name not in linked:
                    self.files[(base / name).relative_to(self.root).as_posix()] = base / name

    @staticmethod
    def _unreadable(exc):
        """os.walk skips a folder it cannot read without a word; a part that was not checked is no pass."""
        raise BrokenInput(f'folder unreadable: {exc.filename} ({exc.strerror})')

    def _skip_git(self, dirs, names):
        if '.git' in dirs:
            dirs.remove('.git')
            self.skipped['.git'] += sum(len(found) for _, _, found in os.walk(self.root / '.git', onerror=self._unreadable))
        if '.git' in names:
            names.remove('.git')
            self.skipped['.git'] += 1

    def skipped_line(self):
        total = sum(self.skipped.values())
        if not total:
            return 'skipped: none'
        return f'skipped: {total} files (' + ', '.join(f'{why}: {n}' for why, n in sorted(self.skipped.items())) + ')'


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_json(path, what):
    try:
        return json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError) as exc:
        raise BrokenInput(f'{what} unreadable: {path} ({exc})')


def has_licence_text_name(rel):
    name = Path(rel)
    return bool(LICENCE_TEXT_NAME.match(name.name)) and name.suffix.lower() in LICENCE_TEXT_SUFFIXES


def is_binary(path, rel):
    if path.suffix.lower() in ASSET_SUFFIXES:
        return True
    try:
        with path.open('rb') as handle:
            return b'\0' in handle.read(8192)
    except OSError as exc:
        raise BrokenInput(f'file unreadable: {rel} ({exc})')


def is_asset(path, rel):
    """Binary files and everything under assets/vendor/ except the licence texts that sit there."""
    return is_binary(path, rel) or (rel.startswith('assets/vendor/') and not has_licence_text_name(rel))


def asset_files(tree):
    """Map of relative path -> file for every shipped asset, including unknown binary files."""
    return {rel: path for rel, path in tree.files.items() if rel != RECORDS and is_asset(path, rel)}


def licence_allowed(expression, allowed=ALLOWED):
    """SPDX expression: AND binds stronger than OR and brackets group; every part of an AND must be allowed, of an OR one.
    What cannot be read (also lower case operators) is refused, and so is every part with a WITH exception."""
    parts = LICENCE_PART.findall(expression)
    if len(parts) > MAX_LICENCE_PARTS:
        return False
    try:
        value, end = read_or(parts, 0, allowed)
    except ValueError:
        return False
    return value and end == len(parts)


def read_or(parts, at, allowed):
    """(allowed?, position behind) of the expression that starts at `at`; ValueError if there is none."""
    value, at = read_and(parts, at, allowed)
    while parts[at:at + 1] == ['OR']:
        other, at = read_and(parts, at + 1, allowed)
        value = value or other
    return value, at


def read_and(parts, at, allowed):
    value, at = read_term(parts, at, allowed)
    while parts[at:at + 1] == ['AND']:
        other, at = read_term(parts, at + 1, allowed)
        value = value and other
    return value, at


def read_term(parts, at, allowed):
    part = parts[at] if at < len(parts) else None
    if part == '(':
        value, at = read_or(parts, at + 1, allowed)
        if parts[at:at + 1] != [')']:
            raise ValueError('bracket not closed')
        return value, at + 1
    if part is None or part in LICENCE_OPERATORS:
        raise ValueError('licence name missing')
    if parts[at + 1:at + 2] != ['WITH']:
        return part in allowed, at + 1
    if at + 2 >= len(parts) or parts[at + 2] in LICENCE_OPERATORS | {'('}:
        raise ValueError('exception name missing')
    return False, at + 3   # no exception is on a list of allowed ones


def check_entry_types(key, number, entry):
    for field in REQUIRED.get(key, ()):
        if field not in entry:
            raise BrokenInput(f'{RECORDS}: "{field}" is required in entry {number} of "{key}"')
    for field, wanted in FIELD_TYPES[key].items():
        if field in entry and not isinstance(entry[field], wanted):
            raise BrokenInput(f'{RECORDS}: "{field}" of entry {number} in "{key}" must be {TYPE_NAMES[wanted]}')
    for item in entry.get('items', []):
        paths = item.get('paths') if isinstance(item, dict) else None
        if not isinstance(item, dict) or not isinstance(item.get('sha256'), str) or not (
                isinstance(paths, list) and all(isinstance(path, str) for path in paths)):
            raise BrokenInput(f'{RECORDS}: "items" of entry {number} in "{key}" must be objects with a "sha256" string and a "paths" list of strings')


def load_records(root):
    data = load_json(root / RECORDS, 'records')
    if not isinstance(data, dict):
        raise BrokenInput(f'{RECORDS}: the records must be an object with lists')
    records = {}
    for key in FIELD_TYPES:
        entries = data.get(key, None if key == 'assets' else [])
        if not isinstance(entries, list):
            raise BrokenInput(f'{RECORDS}: "{key}" must be a list')
        for number, entry in enumerate(entries):
            if not isinstance(entry, dict):
                raise BrokenInput(f'{RECORDS}: entry {number} of "{key}" must be an object')
            check_entry_types(key, number, entry)
        records[key] = entries
    return records


def check_licence_file(root, entry, label):
    name = entry.get('licence_file')
    if not name:
        return []
    path = (root / name).resolve()
    if root not in path.parents:
        return [f'licence file outside the root ({name}): {label}']
    if not path.is_file():
        return [f'licence file missing ({name}): {label}']
    if is_binary(path, name):
        return [f'licence file is not a text file ({name}): {label}']
    if not has_licence_text_name(name):
        return [f'licence file is not named like a licence text ({name}): {label}; name it LICENSE, LIZENZ, COPYING or NOTICE']
    if not path.read_text(encoding='utf-8', errors='replace').strip():
        return [f'licence file is empty ({name}): {label}; add the licence text']
    return []


def check_licence(root, entry, label, allowed=ALLOWED):
    """Licence rules shared by asset records and text records."""
    licence, found = entry.get('licence', ''), []
    if licence == UNCONFIRMED_LICENCE:
        if entry.get('confirmed') is True:
            found.append(f'confirmed but licence UNCONFIRMED: {label}; set "confirmed": false or name the real licence')
    elif licence and not licence_allowed(licence, allowed):
        found.append(f'licence not allowed ({licence}): {label}; use an allowed licence or remove the material')
    elif licence and entry.get('confirmed') is True and licence != OWN_LICENCE and not entry.get('licence_file'):
        found.append(f'confirmed third-party record without licence_file: {label}; add the licence text as "licence_file"')
    return found + check_licence_file(root, entry, label)


def logo_record(record):
    return record.get('path') in LOGO_PATHS and record.get('licence_file') == LOGO_LICENCE_FILE


def check_record(root, record, files):
    path, found = record.get('path', ''), []
    for field in ('path', 'sha256', 'source', 'licence'):
        if not record.get(field):
            found.append(f'record without {field}: {path or "(no path)"}')
    if path not in files:
        return found + [f'record points to a missing file: {path}; delete the record or restore the file']
    if record.get('sha256') and record['sha256'] != sha256(files[path]):
        found.append(f'stale record (checksum differs): {path}; check the origin of the new file, then update the sha256')
    allowed = ALLOWED | {LOGO_LICENCE} if logo_record(record) else ALLOWED
    if record.get('licence') == LOGO_LICENCE and LOGO_LICENCE not in allowed:
        found.append(f'logo licence ({LOGO_LICENCE}) is only for the logo files with licence_file {LOGO_LICENCE_FILE}: {path}')
    return found + check_licence(root, record, path, allowed)


def check_assets(root, records, files):
    found, seen = [], set()
    for record in records:
        if record.get('path') in seen:
            found.append(f'duplicate record: {record.get("path")}')
        seen.add(record.get('path'))
        found += check_record(root, record, files)
    return found + [f'asset without record: {path}; {ADD_ASSET_RECORD}' for path in files if path not in seen]


def check_packages(packages):
    found = []
    for name, package in sorted(packages.items()):
        if not isinstance(package, dict):
            raise BrokenInput(f'package-lock.json: entry "{name}" must be an object')
        if not name:
            continue
        licence = package.get('license')
        if not isinstance(licence, str) or not licence_allowed(licence):
            found.append(f'package licence not allowed ({licence}): {name}')
    return found


def load_object(path, what):
    data = load_json(path, what)
    if not isinstance(data, dict):
        raise BrokenInput(f'{what} must be an object: {path}')
    return data


def check_lockfile(root):
    packages = load_object(root / 'package-lock.json', 'package-lock.json').get('packages')
    if not isinstance(packages, dict):
        raise BrokenInput('lockfile has no "packages" (package-lock.json of lockfileVersion 2 or 3 is needed)')
    found = check_packages(packages)
    if not (root / 'package.json').is_file():
        return found
    manifest = load_object(root / 'package.json', 'package.json')
    for section in ('dependencies', 'devDependencies', 'optionalDependencies'):
        names = manifest.get(section) or {}
        if not isinstance(names, dict):
            raise BrokenInput(f'package.json: "{section}" must be an object')
        found += [f'dependency missing from lockfile: {name} ({section}); run npm install to update package-lock.json'
                  for name in sorted(names) if f'node_modules/{name}' not in packages]
    return found


def dynamic_import_name(node):
    """Literal module name of importlib.import_module("x") or __import__("x"), else None."""
    func = node.func
    called = func.attr if isinstance(func, ast.Attribute) else getattr(func, 'id', '')
    if called not in ('import_module', '__import__') or not node.args:
        return None
    argument = node.args[0]
    if isinstance(argument, ast.Constant) and isinstance(argument.value, str) and not argument.value.startswith('.'):
        return argument.value
    return None


def imported_modules(path):
    try:
        tree = ast.parse(path.read_text(encoding='utf-8'))
    except (OSError, SyntaxError, ValueError) as exc:
        raise BrokenInput(f'Python file unreadable: {path} ({exc})')
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            yield from (alias.name.split('.')[0] for alias in node.names)
        elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
            yield node.module.split('.')[0]
        elif isinstance(node, ast.Call) and dynamic_import_name(node):
            yield dynamic_import_name(node).split('.')[0]


def has_python_shebang(path):
    with path.open('rb') as handle:
        first = handle.readline(200)
    return first.startswith(b'#!') and b'python' in first


def python_files(tree, assets):
    return [rel for rel, path in tree.files.items() if rel not in assets and (rel.endswith('.py') or has_python_shebang(path))]


def local_index(py_files):
    """(folder parts, name) pairs: a .py file or a folder holding .py files hides a package of that name there."""
    index = set()
    for rel in (name for name in py_files if name.endswith('.py')):
        parts = Path(rel).parts
        index.add((parts[:-1], Path(rel).stem))
        index.update((parts[:depth], parts[depth]) for depth in range(len(parts) - 1))
    return index


def resolves_locally(module, rel, index):
    folders = [Path(rel).parts[:-1]]
    for top, extra in EXTRA_SEARCH:
        if rel.startswith(top + '/'):
            folders += [Path(folder).parts for folder in extra]
    return any((folder, module) in index for folder in folders)


def unresolved_imports(tree, py_files):
    """Map of third-party module -> first file importing it, for modules the file cannot find locally."""
    index, unresolved = local_index(py_files), {}
    for rel in py_files:
        for module in sorted(set(imported_modules(tree.files[rel])) - sys.stdlib_module_names):
            if not resolves_locally(module, rel, index):
                unresolved.setdefault(module, rel)
    return unresolved


def check_python(tree, records, py_files, required):
    known = {entry.get('module'): entry for entry in records['python']}
    modules = [entry.get('module') for entry in records['python']]
    found = [f'duplicate python record: {module}' for module in sorted(known) if modules.count(module) > 1]
    unresolved = unresolved_imports(tree, py_files)
    found += [f'python record matches no import: {module}; delete the record' for module in sorted(known)
              if module not in unresolved and not {normalised(module), normalised(known[module].get('package'))} & required]
    flagged = set()
    for module, rel in sorted(unresolved.items()):
        if not has_licence_data(known.get(module)):
            flagged.add(module)
            found.append(f'third-party Python import without record: {module} ({rel}); {ADD_PYTHON_RECORD}')
    for module, entry in sorted(known.items()):  # every record gets the licence check, imported or not
        if module in flagged:
            continue
        if not has_licence_data(entry):
            found.append(f'python record without source or licence: {module}')
        elif not licence_allowed(entry['licence']):
            found.append(f'Python licence not allowed ({entry["licence"]}): {module}')
    return found


def has_licence_data(entry):
    return bool(entry and entry.get('licence') and entry.get('source'))


def normalised(name):
    return re.sub(r'[-_.]+', '-', str(name)).lower()


def is_requirements_file(rel):
    parts = Path(rel).parts
    return rel.endswith('.txt') and (re.fullmatch(r'requirements[^/]*\.txt', parts[-1]) or 'requirements' in parts[:-1])


def requirement_lines(tree):
    """(file, line number, line) of every requirement, comments cut off."""
    for rel, path in tree.files.items():
        if is_requirements_file(rel):
            for number, line in enumerate(path.read_text(encoding='utf-8', errors='replace').splitlines(), 1):
                if line.split('#', 1)[0].strip():
                    yield rel, number, line.split('#', 1)[0].strip()


def requirement_name(line):
    return None if line.startswith('-') else REQUIREMENT_NAME.match(line)


def requirement_names(tree):
    return {normalised(name.group(0)) for _, _, line in requirement_lines(tree) if (name := requirement_name(line))}


def check_requirements(tree, records):
    listed = {normalised(entry.get(key)) for entry in records['python'] for key in ('package', 'module')}
    found = []
    for rel, number, line in requirement_lines(tree):
        name = requirement_name(line)
        if not name:
            found.append(f'requirement not understood: {rel}, line {number}')
        elif normalised(name.group(0)) not in listed:
            found.append(f'requirement without record: {name.group(0)} ({rel}); {ADD_PYTHON_RECORD}')
    return found


def line_of(text, offset):
    return text.count('\n', 0, offset) + 1


def first_match(pattern, text):
    found = pattern.search(text)
    return line_of(text, found.start()) if found else None


def foreign_notice(line):
    """True for a foreign copyright or licence notice; the project's own notices are cut out first."""
    line = OWN_NOTICE.sub(' ', line)
    return bool(FOREIGN_NOTICE.search(line) or COPYRIGHT_NAME.search(line))


def first_header(text):
    for number, line in enumerate(text.split('\n')[:HEADER_LINES], 1):
        if foreign_notice(line):
            return number
    return None


def first_external(text):
    for tag in LOADING_TAG.finditer(text):
        if tag.group(1).lower() == 'link' and not LOADING_REL.search(tag.group(2)):
            continue
        if EXTERNAL_URL.search(tag.group(2)):
            return line_of(text, tag.start())
    return first_match(CSS_EXTERNAL, text) or first_match(JS_EXTERNAL, text)


def content_hash(element):
    return hashlib.sha256(' '.join(element.split()).encode('utf-8')).hexdigest()


def closing_quote(text, quote, begin):
    """Offset of the next quote that is not escaped by a backslash, or the end of the text."""
    at = text.find(quote, begin)
    while at > 0 and backslashes_before(text, at) % 2:
        at = text.find(quote, at + 1)
    return len(text) if at < 0 else at


def backslashes_before(text, at):
    count = 0
    while at - count > 0 and text[at - count - 1] == '\\':
        count += 1
    return count


def data_uri_end(text, start):
    """End offset of the data URI that starts at the match `start`, by what opens it."""
    before = text[max(0, start.start() - MAX_BLANKS_BEFORE):start.start()].rstrip()  # a slice, not the whole text for every URI
    if before.endswith('&quot;'):
        found = text.find('&quot;', start.end())
        return len(text) if found < 0 else found
    if before[-1:] in ('"', "'", '`'):
        return closing_quote(text, before[-1], start.end())
    if before[-1:] == '(':
        found = text.find(')', start.end())
        return len(text) if found < 0 else found
    return DATA_URI_BARE_END.match(text, start.end()).end()


def data_uri_elements(text):
    """(offset, text) of each data URI, read to its closing quote, &quot; or parenthesis, with content after the comma."""
    for start in DATA_URI_START.finditer(text):
        end = data_uri_end(text, start)
        if text[start.end():end].strip():
            yield start.start(), text[start.start():end]


def svg_elements(text):
    """(offset, text) of each outermost <svg> element: nested ones are counted, an unclosed one runs to the end of the file.

    A closing tag at depth 0 that follows an opening tag (one tag closed in several code branches) is read from the last
    opening tag; a closing tag with no opening tag before it is skipped.
    """
    depth, begin = 0, None
    for tag in SVG_TAG.finditer(text):
        if tag.group(0)[1] == '/':
            depth = max(depth - 1, 0)
            if depth == 0 and begin is not None:
                yield begin, text[begin:tag.end()]
            continue
        if depth == 0:
            begin = tag.start()
        if tag.group(0).endswith('/>'):
            if depth == 0:
                yield begin, tag.group(0)
        else:
            depth += 1
    if depth:
        yield begin, text[begin:]


def element_hits(kind, elements):
    """One (kind, first line, content hash) per distinct element of the kind."""
    first = {}
    for offset, element, text in elements:
        first.setdefault(content_hash(element), line_of(text, offset))
    return [(kind, line, digest) for digest, line in first.items()]


def text_hits(rel, text):
    """List of (kind, line, content hash or None) for the third-party material in one text file."""
    suffix = Path(rel).suffix.lower()
    hits = [] if suffix == '.json' else [('foreign-header', first_header(text), None)]  # JSON data has no header
    if suffix in WEB_SUFFIXES:
        hits.append(('external-ref', first_external(text), None))
    hits = [hit for hit in hits if hit[1]] + element_hits('data-uri', [(o, e, text) for o, e in data_uri_elements(text)])
    svgs = [(o, e, text) for o, e in svg_elements(text)] if suffix in MARKUP_SUFFIXES else []
    return hits + element_hits('inline-svg', svgs)


def text_scan(tree, assets, records):
    """(file, hits) for every file with third-party text material that no asset record covers."""
    recorded = {entry.get('path') for entry in records['assets']}
    for rel, path in tree.files.items():
        if rel in recorded or rel == RECORDS:
            continue
        hits = [('min-file', 1, None)] if re.search(r'\.min\.[^/]*$', rel) else []
        if rel not in assets and has_licence_text_name(rel):
            tree.skipped['licence texts'] += 1
        elif rel not in assets:
            hits += text_hits(rel, path.read_text(encoding='utf-8', errors='replace'))
        if hits:
            yield rel, hits


def text_entry_problem(entry):
    kind = entry.get('kind')
    if kind not in TEXT_KINDS:
        return f'text record with unknown kind: {kind}'
    if kind in HASHED_KINDS and not entry.get('reason'):
        if not entry.get('items'):
            return f'text record without items: {kind}; run licence-check.py --root <folder> --hashes and add its output'
    elif not entry.get('path'):
        return f'text record without a path: {kind}; name the one file it is for'
    if not (entry.get('reason') or (entry.get('source') and entry.get('licence'))):
        return f'text record without reason or source and licence: {kind}'
    return None


class TextCover:
    """The valid "text" entries, and which of them (and which listed hashes) the tree used."""

    def __init__(self, entries):
        self.entries = [entry for entry in entries if not text_entry_problem(entry)]
        self.used = set()

    def covers(self, kind, rel, digest):
        for number, entry in enumerate(self.entries):
            if entry['kind'] != kind:
                continue
            if entry.get('path') == rel and not entry.get('items'):
                self.used.add((number,))
                return True
            for item in entry.get('items', []):
                if digest and item['sha256'] == digest and rel in item['paths']:
                    self.used.add((number, digest, rel))
                    return True
        return False

    def unused(self):
        """(errors, stale): an exception that matches nothing is an error; a listed hash or path that is gone is stale."""
        found, stale = [], []
        for number, entry in enumerate(self.entries):
            kind = entry['kind']
            if entry.get('items'):
                stale += [f'listed {kind} hash not found ({item["sha256"][:12]}): {path}; delete it or run --hashes'
                          for item in entry['items'] for path in item['paths'] if (number, item['sha256'], path) not in self.used]
            elif (number,) not in self.used:
                found.append(f'text record matches nothing: {kind} ({entry.get("path")}); delete it')
        return found, stale


def check_text(root, records, scan):
    """(findings, unknown) for text material that no record, exception or listed hash covers."""
    cover = TextCover(records['text'])
    found = [problem for entry in records['text'] if (problem := text_entry_problem(entry))]
    found += [problem for entry in records['text'] if entry.get('licence') and not text_entry_problem(entry)
              for problem in check_licence(root, entry, entry['kind'])]
    unknown = []
    for rel, hits in scan:
        for kind, line, digest in hits:
            if cover.covers(kind, rel, digest):
                continue
            if kind in HASHED_KINDS:
                unknown.append(f'unknown {kind} (sha256 {digest[:12]}): {rel}:{line}; run licence-check.py --root <folder> --hashes and review it')
            else:
                found.append(f'third-party material without record ({kind}): {rel}:{line}; {ADD_TEXT_RECORD}')
    unused, stale = cover.unused()
    return found + unused, unknown + stale


def print_hashes(scan):
    kinds = {kind: {} for kind in sorted(HASHED_KINDS)}
    for rel, hits in scan:
        for kind, _, digest in hits:
            if digest:
                kinds[kind].setdefault(digest, set()).add(rel)
    print(json.dumps({kind: [{'sha256': digest, 'paths': sorted(paths)} for digest, paths in sorted(found.items())]
                      for kind, found in kinds.items()}, indent=2))


def unconfirmed_labels(records):
    labels = [r.get('path') for r in records['assets'] if r.get('confirmed') is not True]
    return labels + [entry['kind'] + (f' ({entry["path"]})' if entry.get('path') else '')
                     for entry in records['text'] if entry.get('licence') and entry.get('confirmed') is not True]


def run(root, hashes_only=False):
    records = load_records(root)
    tree = Tree(root)
    assets = asset_files(tree)
    scan = list(text_scan(tree, assets, records))
    if hashes_only:
        print_hashes(scan)
        return None
    py_files = python_files(tree, assets)
    found = check_assets(root, records['assets'], assets) + check_python(tree, records, py_files, requirement_names(tree)) + check_requirements(tree, records)
    text_found, unknown = check_text(root, records, scan)
    found += text_found + [f'symlink in the tree: {rel}' for rel in tree.symlinks] + check_lockfile(root)
    counts = f'{len(records["assets"])} assets, {len(records["text"])} text, {len(records["python"])} python'
    return Report(counts, found, unknown, unconfirmed_labels(records), tree.skipped_line())


def main(argv=None):
    parser = argparse.ArgumentParser(description='Licence check.')
    parser.add_argument('--root', type=Path, required=True, help='the folder to check')
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--release', action='store_true', help='unconfirmed records and unknown hashes fail')
    modes.add_argument('--hashes', action='store_true', help='print the hashes of inline SVGs and data URIs as record items')
    args = parser.parse_args(argv)
    try:
        report = run(args.root.resolve(), args.hashes)
    except BrokenInput as exc:
        print(f'ERROR: {exc}', file=sys.stderr)
        return 2
    if report is None:
        return 0
    print(f'records: {report.counts}')
    print(report.skipped)
    for line in report.found:
        print(f'FAIL: {line}')
    for line in report.unknown:
        print(f'{"FAIL" if args.release else "WARNING"}: {line}')
    for label in report.unconfirmed:
        print(f'{"FAIL" if args.release else "WARNING"}: UNCONFIRMED origin: {label}')
    failed = bool(report.found) or (args.release and bool(report.unconfirmed or report.unknown))
    open_items = len(report.unconfirmed) + len(report.unknown)
    print('LICENCES: ' + ('FAILED' if failed else 'OK' + (f' ({open_items} open)' if open_items else '')))
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())

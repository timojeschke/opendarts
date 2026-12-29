#!/usr/bin/env python3
"""Tests for scripts/licence-check.py (standard library only, real files in temporary folders).

  python3 -I scripts/test_licence_check.py
"""
import contextlib
import hashlib
import importlib.util
import io
import json
import os
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

PFAD = Path(__file__).resolve().parent / 'licence-check.py'
spec = importlib.util.spec_from_file_location('licence_check', PFAD)
check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check)

IMAGE = b'\x89PNG\r\n\x1a\n\0\0\0\rIHDR'
LOCK = {'lockfileVersion': 3, 'packages': {'': {'name': 'app'}, 'node_modules/a': {'license': 'MIT'}}}


def record(path, content, **extra):
    entry = {'path': path, 'sha256': hashlib.sha256(content).hexdigest(), 'source': 'test source',
             'licence': 'AGPL-3.0-or-later', 'confirmed': True}
    return {**entry, **extra}


class CheckCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.write('assets/logo.png', IMAGE)
        self.write_lock(LOCK)
        self.write_records([record('assets/logo.png', IMAGE)])

    def write(self, rel, content):
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)

    def write_lock(self, lock):
        self.write('package-lock.json', json.dumps(lock).encode())

    def write_records(self, assets, python=(), text=()):
        data = {'assets': assets, 'python': list(python), 'text': list(text)}
        self.write(check.RECORDS, json.dumps(data).encode())

    def assert_finding(self, message, *flags, code=1):
        got, out = self.run_check(*flags)
        self.assertEqual(got, code, out)
        self.assertIn(message, out)
        return out

    def assert_clean(self, *flags):
        code, out = self.run_check(*flags)
        self.assertEqual(code, 0, out)
        return out

    def run_check(self, *flags):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = check.main(['--root', str(self.root), *flags])
        return code, out.getvalue() + err.getvalue()


class Expressions(unittest.TestCase):
    """licence_allowed reads an SPDX expression: AND binds stronger than OR, brackets count, everything unreadable is refused."""

    def test_allowed_expressions(self):
        for expression in ('MIT', '(MIT)', '((MIT))', 'MIT OR GPL-3.0', '(MIT OR GPL-3.0-only)', 'ISC AND MIT',
                           '((MIT OR GPL-3.0) AND (ISC OR X))', 'MIT OR (GPL-3.0 AND X)', 'MIT AND (ISC OR GPL-3.0)',
                           'MIT OR GPL-3.0 AND X', 'MIT OR GPL-2.0 WITH Classpath-exception-2.0'):
            with self.subTest(expression=expression):
                self.assertTrue(check.licence_allowed(expression))

    def test_refused_expressions(self):
        for expression in ('(MIT OR GPL-3.0) AND LicenseRef-Proprietary', 'LicenseRef-Proprietary AND (GPL-3.0 OR MIT)',
                           '((MIT OR GPL-3.0) AND (X))', 'mit or gpl-3.0', 'MIT WITH Classpath-exception-2.0', '', '  ', '()',
                           '(MIT', 'MIT)', ') MIT (', 'MIT AND', 'OR MIT', 'AND', 'MIT ISC', '(MIT ISC)', '(MIT ISC', '(MIT) (ISC)', 'MIT WITH',
                           'MIT OR', '(' * 5000 + 'MIT' + ')' * 5000, 'SEE LICENSE IN LICENSE.md'):
            with self.subTest(expression=expression[:60]):
                self.assertFalse(check.licence_allowed(expression))


class Licences(CheckCase):
    def test_complete_records_pass(self):
        code, out = self.run_check()
        self.assertEqual((code, 'LICENCES: OK' in out), (0, True), out)

    def test_image_without_record_fails(self):
        self.write('assets/new.png', IMAGE + b'1')
        code, out = self.run_check()
        self.assertEqual(code, 1)
        self.assertIn('asset without record: assets/new.png', out)

    def test_replaced_image_with_old_record_fails(self):
        self.write('assets/logo.png', IMAGE + b'changed')
        code, out = self.run_check()
        self.assertEqual(code, 1)
        self.assertIn('stale record', out)

    def test_package_with_unknown_licence_fails(self):
        for licence in ('GPL-3.0-only', None):
            with self.subTest(licence=licence):
                package = {} if licence is None else {'license': licence}
                self.write_lock({'packages': {'': {}, 'node_modules/b': package}})
                code, out = self.run_check()
                self.assertEqual(code, 1)
                self.assertIn('package licence not allowed', out)

    def test_dual_licensed_package_needs_one_allowed_alternative(self):
        self.write_lock({'packages': {'node_modules/c': {'license': '(MIT OR GPL-3.0-only)'}}})
        self.assertEqual(self.run_check()[0], 0)

    def test_record_for_deleted_file_fails(self):
        (self.root / 'assets/logo.png').unlink()
        code, out = self.run_check()
        self.assertEqual(code, 1)
        self.assertIn('record points to a missing file: assets/logo.png', out)

    def test_unknown_binary_type_fails(self):
        self.write('assets/model.zzz', b'abc\0def')
        code, out = self.run_check()
        self.assertEqual(code, 1)
        self.assertIn('asset without record: assets/model.zzz', out)

    def test_unconfirmed_record_warns_normally_and_fails_for_release(self):
        self.write_records([record('assets/logo.png', IMAGE, confirmed=False)])
        code, out = self.run_check()
        self.assertEqual((code, 'WARNING: UNCONFIRMED origin: assets/logo.png' in out), (0, True), out)
        code, out = self.run_check('--release')
        self.assertEqual(code, 1)
        self.assertIn('FAIL: UNCONFIRMED origin: assets/logo.png', out)

    def test_licence_not_on_allow_list_fails(self):
        self.write_records([record('assets/logo.png', IMAGE, licence='CC-BY-NC-4.0')])
        self.assertIn('licence not allowed (CC-BY-NC-4.0)', self.run_check()[1])

    def test_named_licence_file_must_exist(self):
        self.write_records([record('assets/logo.png', IMAGE, licence_file='assets/LICENSE.txt')])
        self.assertIn('licence file missing', self.run_check()[1])

    def test_everything_under_vendor_needs_a_record(self):
        self.write('assets/vendor/lib.js', b'var x;')
        self.assertIn('asset without record: assets/vendor/lib.js', self.run_check()[1])

    def test_third_party_python_import_needs_record(self):
        self.write('api/service.py', b'import json\nimport pillowlike\nimport service_helper\n')
        self.write('api/service_helper.py', b'')
        code, out = self.run_check()
        self.assertEqual(code, 1)
        self.assertIn('third-party Python import without record: pillowlike', out)
        self.assertNotIn('service_helper', out)
        entry = {'module': 'pillowlike', 'source': 'https://example.test', 'licence': 'HPND'}
        self.write_records([record('assets/logo.png', IMAGE)], [entry])
        self.assertEqual(self.run_check()[0], 0)

    def test_broken_records_exit_2(self):
        self.write(check.RECORDS, b'{not json')
        self.assertEqual(self.run_check()[0], 2)

    def test_missing_lockfile_exit_2(self):
        (self.root / 'package-lock.json').unlink()
        self.assertEqual(self.run_check()[0], 2)


class RecordRules(CheckCase):
    def test_confirmed_record_with_unconfirmed_licence_fails_even_for_release(self):
        self.write_records([record('assets/logo.png', IMAGE, licence='UNCONFIRMED')])
        for flags in ((), ('--release',)):
            with self.subTest(flags=flags):
                self.assert_finding('confirmed but licence UNCONFIRMED: assets/logo.png', *flags)

    def test_confirmed_third_party_record_needs_a_licence_file(self):
        self.write_records([record('assets/logo.png', IMAGE, licence='Apache-2.0')])
        self.assert_finding('confirmed third-party record without licence_file: assets/logo.png')
        self.write_records([record('assets/logo.png', IMAGE, licence='AGPL-3.0-or-later')])
        self.assert_clean()

    def test_licence_file_must_be_a_text_file_inside_the_root(self):
        self.write('assets/LICENSE.png', IMAGE + b'2')
        self.write_records([record('assets/logo.png', IMAGE, licence_file='assets/LICENSE.png')])
        out = self.assert_finding('licence file is not a text file (assets/LICENSE.png)')
        self.assertIn('asset without record: assets/LICENSE.png', out)
        self.write_records([record('assets/logo.png', IMAGE, licence_file='../outside.txt')])
        self.assert_finding('licence file outside the root (../outside.txt)')

    def logo_records(self, path='docs/logo-dark.svg', licence_file='LICENSE-logo.txt'):
        self.write(path, b'<svg/>' if path.endswith('.svg') else IMAGE + b'9')
        self.write('LICENSE-logo.txt', b'terms')
        self.write('LICENSE-other.txt', b'terms')
        self.write_records([record('assets/logo.png', IMAGE), record(
            path, (self.root / path).read_bytes(), licence='LicenseRef-OpenDarts-Logo', licence_file=licence_file)])

    def test_logo_licence_is_allowed_for_a_logo_file_with_the_logo_licence_text(self):
        self.logo_records()
        self.assertNotIn('FAIL', self.assert_clean('--release'))

    def test_logo_licence_is_refused_anywhere_else(self):
        self.logo_records('assets/foreign.png')
        self.assert_finding('logo licence (LicenseRef-OpenDarts-Logo) is only for')
        self.logo_records(licence_file='LICENSE-other.txt')
        self.assert_finding('logo licence (LicenseRef-OpenDarts-Logo) is only for')
        self.logo_records()
        self.write_records([record('assets/logo.png', IMAGE), record(
            'docs/logo-dark.svg', b'<svg/>', licence='LicenseRef-OpenDarts-Logo')])
        self.assert_finding('logo licence (LicenseRef-OpenDarts-Logo) is only for')

    def test_logo_licence_is_refused_for_packages_python_records_and_text_records(self):
        self.write_lock({'packages': {'': {}, 'node_modules/b': {'license': 'LicenseRef-OpenDarts-Logo'}}})
        self.assert_finding('package licence not allowed (LicenseRef-OpenDarts-Logo)')
        self.write_lock(LOCK)
        self.write('app.py', b'import numpy\n')
        entry = {'module': 'numpy', 'package': 'numpy', 'source': 's', 'licence': 'LicenseRef-OpenDarts-Logo'}
        self.write_records([record('assets/logo.png', IMAGE)], python=[entry])
        self.assert_finding('Python licence not allowed (LicenseRef-OpenDarts-Logo)')
        text = {'kind': 'min-file', 'path': 'a.min.js', 'source': 's', 'licence': 'LicenseRef-OpenDarts-Logo'}
        self.write('a.min.js', b'x')
        self.write_records([record('assets/logo.png', IMAGE)], text=[text])
        self.assert_finding('licence not allowed (LicenseRef-OpenDarts-Logo)')

    def test_licence_file_needs_a_licence_text_name(self):
        self.write('assets/notes.txt', b'terms')
        self.write_records([record('assets/logo.png', IMAGE, licence_file='assets/notes.txt')])
        self.assert_finding('licence file is not named like a licence text (assets/notes.txt)')

    def test_empty_licence_file_is_a_finding(self):
        self.write('assets/LICENSE.txt', b' \n')
        self.write_records([record('assets/logo.png', IMAGE, licence_file='assets/LICENSE.txt')])
        self.assert_finding('licence file is empty (assets/LICENSE.txt)')

    def test_python_record_without_a_matching_import_is_an_error(self):
        self.write('app.py', b'import numpy\n')
        entries = [{'module': 'numpy', 'package': 'numpy', 'source': 's', 'licence': 'MIT'},
                   {'module': 'flask', 'package': 'flask', 'source': 's', 'licence': 'MIT'}]
        self.write_records([record('assets/logo.png', IMAGE)], python=entries)
        out = self.assert_finding('python record matches no import: flask')
        self.assertNotIn('matches no import: numpy', out)

    def test_second_python_record_for_a_module_does_not_hide_the_first(self):
        self.write('app.py', b'import numpy\n')
        entries = [{'module': 'numpy', 'source': 's', 'licence': 'GPL-3.0-only'},
                   {'module': 'numpy', 'source': 's', 'licence': 'MIT'}]
        self.write_records([record('assets/logo.png', IMAGE)], python=entries)
        self.assert_finding('duplicate python record: numpy')

    def test_records_with_wrong_field_types_exit_2_with_a_message(self):
        good = record('assets/logo.png', IMAGE)
        broken = {
            'path': {'assets': [{**good, 'path': 5}], 'python': []},
            'confirmed': {'assets': [{**good, 'confirmed': 'yes'}], 'python': []},
            'module': {'assets': [], 'python': [{'module': 5, 'source': 's', 'licence': 'MIT'}]},
            'items': {'assets': [], 'python': [], 'text': [{'kind': 'inline-svg', 'items': 'x'}]},
            'item paths': {'assets': [], 'python': [], 'text': [{'kind': 'inline-svg', 'items': [{'sha256': 'a', 'paths': 'x'}]}]},
        }
        for name, content in broken.items():
            with self.subTest(name=name):
                self.write(check.RECORDS, json.dumps(content).encode())
                self.assert_finding('must be', code=2)

    def test_records_that_are_not_objects_exit_2_with_a_message(self):
        broken = {
            'asset': {'assets': ['assets/logo.png'], 'python': []},
            'python': {'assets': [], 'python': ['PIL']},
            'text': {'assets': [], 'python': [], 'text': [3]},
            'top level': ['assets'],
        }
        for name, content in broken.items():
            with self.subTest(name=name):
                self.write(check.RECORDS, json.dumps(content).encode())
                self.assert_finding('must be an object', code=2)

    def test_root_is_mandatory(self):
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as raised:
            check.main([])
        self.assertEqual(raised.exception.code, 2)


class LogoTerms(unittest.TestCase):
    def test_logo_terms_list_exactly_the_files_the_check_allows(self):
        here = Path(__file__).resolve().parent
        found = [*here.parent.glob('LICENSE-logo.txt'), *here.glob('*/LICENSE-logo.txt')]
        self.assertTrue(found, 'LICENSE-logo.txt not found')
        listed = {line.strip() for line in found[0].read_text(encoding='utf-8').splitlines() if line.startswith('    ')}
        self.assertEqual(listed, set(check.LOGO_PATHS))
        self.assertEqual(len(check.LOGO_PATHS), 13)


class Walk(CheckCase):
    def test_build_and_cache_folders_at_any_depth_are_checked(self):
        for rel in ('dist/a.png', 'node_modules/p/b.png', 'x/__pycache__/c.png', 'y/dist/d.png'):
            with self.subTest(rel=rel):
                self.write(rel, IMAGE + rel.encode())
                self.assert_finding(f'asset without record: {rel}')
                (self.root / rel).unlink()

    def test_git_folder_is_skipped_and_reported(self):
        self.write('.git/objects/blob.png', IMAGE + b'g')
        self.assertIn('skipped: 1 files (.git: 1)', self.assert_clean())

    def test_nothing_skipped_is_stated(self):
        self.assertIn('skipped: none', self.assert_clean())

    def test_symlink_is_reported_because_it_hides_its_target(self):
        (self.root / 'assets/link.png').symlink_to(self.root / 'assets/logo.png')
        self.assert_finding('symlink in the tree: assets/link.png')


class Lockfile(CheckCase):
    def test_wrongly_typed_package_json_or_lockfile_exits_2_with_a_message(self):
        cases = {
            'package.json is a list': ('package.json', [1]),
            'dependencies is a list': ('package.json', {'dependencies': ['a']}),
            'lock entry is not an object': ('package-lock.json', {'packages': {'node_modules/a': 'MIT'}}),
            'lock is a list': ('package-lock.json', [1]),
        }
        for name, (rel, content) in cases.items():
            with self.subTest(name=name):
                self.write(rel, json.dumps(content).encode())
                self.assert_finding('must be', code=2)
                self.write_lock(LOCK)
                (self.root / 'package.json').unlink(missing_ok=True)

    def test_lockfile_without_packages_exits_2(self):
        self.write_lock({'lockfileVersion': 1, 'dependencies': {'a': {}}})
        self.assert_finding('lockfile has no "packages"', code=2)

    def test_dependency_missing_from_lockfile_fails(self):
        self.write('package.json', json.dumps({'devDependencies': {'a': '1', 'esbuild': '0.1'}}).encode())
        self.assert_finding('dependency missing from lockfile: esbuild')

    def test_dependency_in_lockfile_passes(self):
        self.write('package.json', json.dumps({'devDependencies': {'a': '1'}}).encode())
        self.assert_clean()


class PythonImports(CheckCase):
    def test_every_python_file_of_the_folder_is_checked(self):
        self.write('tools/emu/play.py', b'import numpy as np\nfrom playwright.sync_api import sync_playwright\n')
        out = self.assert_finding('third-party Python import without record: numpy')
        self.assertIn('without record: playwright', out)
        entries = [{'module': name, 'source': 'https://example.test', 'licence': 'BSD-3-Clause'} for name in ('numpy', 'playwright')]
        self.write_records([record('assets/logo.png', IMAGE)], entries)
        self.assert_clean()

    def test_literal_dynamic_imports_are_reported(self):
        self.write('tools/dyn.py', b'import importlib\nimportlib.import_module("alpha.sub")\n__import__("beta")\n')
        out = self.assert_finding('without record: alpha')
        self.assertIn('without record: beta', out)

    def test_a_record_without_a_path_is_reported_without_its_content(self):
        broken = {**record('assets/logo.png', IMAGE), 'path': '', 'source': 'Alex Example at home'}
        self.write_records([record('assets/logo.png', IMAGE), broken])
        out = self.assert_finding('record without path: (no path)')
        self.assertNotIn('Alex Example', out)

    def test_requirements_files_are_reported(self):
        self.write('tools/requirements-dev.txt', b'# tools\nFlask-Thing==1.0\n-r other.txt\n-e git+https://example.test/x.git\n')
        out = self.assert_finding('requirement without record: Flask-Thing (tools/requirements-dev.txt)')
        self.assertIn('requirement not understood: tools/requirements-dev.txt, line 4', out)
        self.assertNotIn('git+https', out)
        entry = {'module': 'flask_thing', 'package': 'flask.thing', 'source': 'https://example.test', 'licence': 'MIT'}
        self.write_records([record('assets/logo.png', IMAGE)], [entry])
        self.assertNotIn('Flask-Thing', self.run_check()[1])

    def test_folder_without_python_files_does_not_hide_a_package(self):
        self.write('docs/numpy/notes.txt', b'x')
        self.write('docs/numpy.txt', b'x')
        self.write('docs/a.py', b'import numpy\n')
        self.assert_finding('without record: numpy')

    def test_local_module_hides_only_for_files_that_can_find_it(self):
        self.write('docs/numpy/part.py', b'')
        self.write('docs/use.py', b'import numpy\n')
        self.assert_clean()
        self.write('tools/a.py', b'import numpy\n')
        self.assert_finding('without record: numpy')

    def test_module_file_in_the_own_folder_resolves(self):
        self.write('api/numpy.py', b'')
        self.write('api/use.py', b'import numpy\n')
        self.assert_clean()

    def test_tests_and_their_subfolders_may_import_from_api_and_scripts_only(self):
        self.write('api/shared.py', b'')
        self.write('scripts/helper.py', b'')
        self.write('tests/sub/deep/e2e.py', b'import shared\nimport helper\n')
        self.assert_clean()
        self.write('scripts/tool.py', b'import shared\n')
        self.write('tools/sub/other.py', b'import shared\n')
        self.assert_clean()
        self.write('docs/other.py', b'import shared\n')
        self.assert_finding('without record: shared')

    def test_python_file_without_suffix_but_with_a_python_shebang_is_checked(self):
        self.write('bin/run', b'#!/usr/bin/env python3\nimport numpy\n')
        self.write('bin/shell', b'#!/bin/sh\nimport numpy\n')
        out = self.assert_finding('without record: numpy (bin/run)')
        self.assertNotIn('bin/shell', out)

    def test_requirements_folder_is_checked_like_requirements_files(self):
        self.write('requirements/base.txt', b'flask==3\n')
        self.assert_finding('requirement without record: flask (requirements/base.txt)')

    def test_python_file_with_a_syntax_error_exits_2(self):
        self.write('tools/bad.py', b'def (:\n')
        self.assert_finding('Python file unreadable', code=2)

    def test_folder_that_cannot_be_read_exits_2(self):
        real = os.scandir

        def locked(path):
            if str(path).endswith('locked'):
                raise PermissionError(13, 'Permission denied', str(path))
            return real(path)
        for name in ('tools/locked/a.py', '.git/locked/a'):
            with self.subTest(name=name), mock.patch.object(os, 'scandir', locked):
                self.write(name, b'x = 1\n')
                self.assert_finding('folder unreadable', code=2)


def digest(text):
    return hashlib.sha256(' '.join(text.split()).encode()).hexdigest()


SVG = '<svg viewBox="0 0 1 1">\n  <path d="M0 0"/></svg>'
DATA_URI_TEXT = 'data:image/png;base64,AAAA'
PAGE = f'<button>{SVG}</button>\n'.encode()
STYLE = f'a{{background:url("{DATA_URI_TEXT}")}}\n'.encode()


def hashed_record(kind, text, *paths, **extra):
    entry = {'kind': kind, 'source': 'icons, origin not documented', 'licence': 'UNCONFIRMED', 'confirmed': False,
             'items': [{'sha256': digest(text), 'paths': list(paths)}]}
    return {**entry, **extra}


# (label, kind reported, file, content) for kinds that fail without a record
BAD_CODE = [
    ('minified file', 'min-file', 'assets/lib.min.js', b'var a;\n'),
    ('external script', 'external-ref', 'index.html', b'<script src="https://cdn.example.test/x.js"></script>\n'),
]
# header lines that must be reported / must not be reported (first lines of a file)
FOREIGN_HEADERS = [
    '/*! lib v1.0 */', '/*! lib v1.0 | (c) Example Author */', '/* (c) 2012 Example Author */', ' * MIT License', '// GNU General Public License v3',
    '# LGPL-2.1-or-later', '// MPL-2.0', '// CC-BY-4.0', '// Copyright Foo Inc.', '// © 2020 Foo',
    '// SPDX-License-Identifier: MIT', '// Licensed under the Apache License', '// Copyright (c) 2026 Darts contributors',
    '// Copyright (c) 2026 OpenDarts. Copyright (c) 2001 Foo', '// OpenDarts wrote this, Copyright Foo Inc.',
    '// SPDX-License-Identifier: AGPL-3.0-only', '/*! OpenDarts port of jQuery v3.7 */', '/*! OpenDarts\n * jQuery v3.7 */',
]
OWN_OR_PLAIN_HEADERS = [
    '// SPDX-License-Identifier: AGPL-3.0-or-later', '// Copyright (c) 2026 OpenDarts contributors', '# Copyright 2026 OpenDarts',
    '// \u00a9 2026 OpenDarts', '/*! OpenDarts */', '/*! OpenDarts contributors */', '// \u00a9 opendarts.eu', 'x = f(c) + g(c)', 'y = f(c) 2024', 'if (c) return x;', 'const copyrightYear = 2026;',
]
EXTERNAL_LOADS = [
    '<script src="https://cdn.example.test/x.js"></script>',
    'import lib from "https://cdn.example.test/m.js";',
    'const m = await import("https://cdn.example.test/m.js");',
    'importScripts("https://cdn.example.test/w.js");',
    's.src = "https://cdn.example.test/x.js";', 's.src = "https://opendarts.eu@evil.test/x.js";', 's.src = "https://opendarts.eu:x@evil.test/x.js";', 's.src = "https://opendarts.eu%20@evil.test/x.js";',
    's.src = "https://opendarts.eu;x@evil.test/x.js";', 's.src = "https://opendarts.eu:84' '43@evil.test/x.js";', 'import("https://${h}/a.js");',
    'import("http://[2001:db8::1]/a.js");',
]
OWN_DOMAIN_LOADS = [
    '<script src="https://app.opendarts.eu/x.js"></script>',
    's.src = "https://app.opendarts.eu/x.js";',
    '<img src="//cdn.opendarts.eu/a.png">', 's.src = "https://opendarts.eu/x.js";', 's.src = "https://opendarts.eu:8443/x.js";',
]


class TextMaterial(CheckCase):
    def test_each_kind_without_a_record_fails_and_says_what_is_missing(self):
        for label, kind, rel, content in BAD_CODE:
            with self.subTest(label=label):
                self.write(rel, content)
                out = self.assert_finding(f'third-party material without record ({kind}): {rel}')
                self.assertIn('add a "text" record with a path', out)
                (self.root / rel).unlink()

    def test_foreign_headers_are_reported_and_own_or_plain_lines_are_not(self):
        for line in FOREIGN_HEADERS:
            with self.subTest(foreign=line):
                self.write('src/lib.js', (line + '\nvar a;\n').encode())
                self.assert_finding('(foreign-header): src/lib.js')
        for line in OWN_OR_PLAIN_HEADERS:
            with self.subTest(own=line):
                self.write('src/lib.js', (line + '\nvar a;\n').encode())
                self.assert_clean()

    def test_header_below_the_header_zone_is_not_reported(self):
        self.write('src/late.js', b'\n' * 60 + b'// Copyright (c) 2009 Example Author\n')
        self.assert_clean()

    def test_external_loading_in_all_its_forms_is_reported(self):
        loading = {
            'stylesheet': '<link rel="stylesheet" href="//cdn.example.test/a.css">',
            'font': '<link rel=preload as=font href="https://cdn.example.test/f.woff2">',
            'image': '<img\n alt="x"\n src=\'http://img.example.test/a.png\'>',
            'css url': '<style>a{background:url(https://img.example.test/a.png)}</style>',
            'css import': '<style>@import "https://cdn.example.test/a.css";</style>',
            **{f'js {n}': line for n, line in enumerate(EXTERNAL_LOADS[1:])},
        }
        for name, content in loading.items():
            with self.subTest(name=name):
                self.write('page.html', content.encode())
                self.assert_finding('(external-ref): page.html')

    def test_links_assignments_and_our_own_domain_are_not_external_loading(self):
        harmless = ['<a href="https://example.test">x</a>', '<link rel="canonical" href="https://example.test/">',
                    '<script>b.href="http://"+h</script>', *OWN_DOMAIN_LOADS]
        for content in harmless:
            with self.subTest(content=content):
                self.write('page.html', content.encode())
                self.assert_clean()

    def test_text_model_formats_need_an_asset_record(self):
        for suffix in ('.stl', '.step', '.lottie'):
            with self.subTest(suffix=suffix):
                self.write(f'assets/part{suffix}', b'solid x')
                self.assert_finding(f'asset without record: assets/part{suffix}')
                (self.root / f'assets/part{suffix}').unlink()

    def test_licence_texts_and_covered_assets_are_not_scanned_for_headers(self):
        self.write('LICENSE', b'Copyright (c) 2009 Example Author\nPermission is hereby granted\n')
        self.write('assets/vendor/lib.js', b'/* Copyright (c) 2009 Example Author */ var a;\n')
        self.write('assets/vendor/LICENSE-lib.txt', b'MIT Copyright (c) 2009 Example Author\n')
        lib = record('assets/vendor/lib.js', b'/* Copyright (c) 2009 Example Author */ var a;\n', licence_file='assets/vendor/LICENSE-lib.txt')
        self.write_records([record('assets/logo.png', IMAGE), lib])
        self.assertIn('skipped: 2 files (licence texts: 2)', self.assert_clean())


class Exceptions(CheckCase):
    def exception(self, **extra):
        return {'kind': 'external-ref', 'path': 'index.html', 'reason': 'documentation sample', **extra}

    def test_exception_with_a_path_covers_that_file_only(self):
        self.write('index.html', BAD_CODE[1][3])
        self.write('other.html', BAD_CODE[1][3])
        self.write_records([record('assets/logo.png', IMAGE)], text=[self.exception()])
        out = self.assert_finding('(external-ref): other.html')
        self.assertNotIn('(external-ref): index.html', out)

    def test_exception_without_a_path_is_an_error(self):
        self.write('index.html', BAD_CODE[1][3])
        entry = {k: v for k, v in self.exception().items() if k != 'path'}
        self.write_records([record('assets/logo.png', IMAGE)], text=[entry])
        out = self.assert_finding('text record without a path: external-ref')
        self.assertIn('(external-ref): index.html', out)

    def test_exception_or_record_that_matches_nothing_is_an_error(self):
        self.write_records([record('assets/logo.png', IMAGE)], text=[self.exception()])
        self.assert_finding('text record matches nothing: external-ref (index.html)')

    def test_entry_without_reason_or_source_and_unknown_kind_are_findings(self):
        self.write_records([record('assets/logo.png', IMAGE)], text=[{'kind': 'min-file', 'path': 'a.min.js'}, {'kind': 'nonsense', 'reason': 'x'}])
        out = self.assert_finding('text record without reason or source and licence: min-file')
        self.assertIn('text record with unknown kind: nonsense', out)


class HashedMaterial(CheckCase):
    def test_unknown_svg_or_data_uri_warns_and_fails_for_release(self):
        for kind, rel, content in (('inline-svg', 'index.html', PAGE), ('data-uri', 'assets/x.css', STYLE)):
            with self.subTest(kind=kind):
                self.write(rel, content)
                out = self.assert_clean()
                self.assertIn(f'WARNING: unknown {kind}', out)
                self.assertIn('--hashes', out)
                self.assert_finding(f'FAIL: unknown {kind}', '--release')
                (self.root / rel).unlink()

    def test_listed_hash_covers_the_element_whatever_its_whitespace(self):
        self.write('index.html', PAGE)
        self.write_records([record('assets/logo.png', IMAGE)], text=[hashed_record('inline-svg', SVG, 'index.html')])
        self.assertNotIn('unknown', self.assert_clean())
        self.write('index.html', f'<p>\n<svg   viewBox="0 0 1 1"> <path d="M0 0"/></svg></p>'.encode())
        self.assertNotIn('unknown', self.run_check()[1])

    def test_changed_element_or_other_file_is_unknown_even_if_the_record_is_confirmed(self):
        self.write_records([record('assets/logo.png', IMAGE)], text=[hashed_record(
            'inline-svg', SVG, 'index.html', licence='MIT', confirmed=True, licence_file='LICENSE-icons.txt')])
        self.write('LICENSE-icons.txt', b'terms')
        self.write('index.html', PAGE.replace(b'M0 0', b'M9 9'))
        self.write('other.html', PAGE)
        out = self.assert_finding('FAIL: unknown inline-svg', '--release')
        self.assertIn('index.html:1', out)
        self.assertIn('other.html:1', out)

    def test_record_without_items_covers_nothing(self):
        self.write('index.html', PAGE)
        entry = {'kind': 'inline-svg', 'source': 'icons', 'licence': 'UNCONFIRMED', 'confirmed': False}
        self.write_records([record('assets/logo.png', IMAGE)], text=[entry])
        out = self.assert_finding('text record without items: inline-svg')
        self.assertIn('unknown inline-svg', out)

    def test_listed_hash_that_is_not_in_the_tree_warns_and_fails_the_release(self):
        message = f'listed inline-svg hash not found ({digest(SVG)[:12]}): '
        self.write_records([record('assets/logo.png', IMAGE)], text=[hashed_record('inline-svg', SVG, 'gone.html')])
        self.assertIn('WARNING: ' + message + 'gone.html', self.assert_clean())
        self.assert_finding('FAIL: ' + message + 'gone.html', '--release')

    def test_changed_removed_or_renamed_icon_is_dev_green_and_release_red(self):
        records = [record('assets/logo.png', IMAGE)]
        confirmed = {'licence': 'AGPL-3.0-or-later', 'confirmed': True}
        cases = {'changed': lambda: self.write('index.html', PAGE.replace(b'M0 0', b'M9 9')),
                 'removed': lambda: (self.root / 'index.html').unlink(),
                 'renamed': lambda: (self.root / 'index.html').rename(self.root / 'start.html')}
        for name, change in cases.items():
            with self.subTest(name=name):
                self.write('index.html', PAGE)
                self.write_records(records, text=[hashed_record('inline-svg', SVG, 'index.html', **confirmed)])
                self.assert_clean('--release')
                change()
                self.assertEqual(self.run_check()[0], 0)
                self.assertEqual(self.run_check('--release')[0], 1)
                for rel in ('index.html', 'start.html'):
                    (self.root / rel).unlink(missing_ok=True)

    def test_stale_exception_with_a_path_stays_a_hard_error(self):
        entry = {'kind': 'min-file', 'path': 'gone.min.js', 'reason': 'fixture'}
        self.write_records([record('assets/logo.png', IMAGE)], text=[entry])
        self.assert_finding('text record matches nothing: min-file (gone.min.js)')

    def test_data_uri_is_hashed_to_its_closing_quote_or_parenthesis(self):
        quoted = "data:image/svg+xml,%3Csvg xmlns='http://x' viewBox='0 0 1 1'%3E%3C/svg%3E"
        unquoted = "data:image/svg+xml,%3Csvg xmlns='http://x'%3E%3C/svg%3E"
        self.write('assets/a.css', f'a{{mask:url("{quoted}")}} b{{background:url({unquoted})}}\n'.encode())
        printed = json.loads(self.run_check('--hashes')[1])['data-uri']
        self.assertEqual({item['sha256'] for item in printed}, {digest(quoted), digest(unquoted)})

    def test_svg_hash_covers_nested_and_unclosed_elements_whole(self):
        nested = '<svg viewBox="0 0 1 1"><svg><path d="M0 0"/></svg><path d="M1 1"/></svg>'
        unclosed = '<svg viewBox="0 0 2 2"><path d="M2 2"/>'
        self.write('a.html', f'<p>{nested}</p>'.encode())
        self.write('b.html', f'<p>{unclosed}\n</p>'.encode())
        printed = json.loads(self.run_check('--hashes')[1])['inline-svg']
        by_path = {item['paths'][0]: item['sha256'] for item in printed}
        self.assertEqual(by_path['a.html'], digest(nested))
        self.assertEqual(by_path['b.html'], digest(unclosed + '\n</p>'))

    def hashes_of(self, kind, rel, text):
        for old in self.root.glob('*.[hjc][stm]*'):
            old.unlink()
        self.write(rel, text.encode())
        return {item['sha256'] for item in json.loads(self.run_check('--hashes')[1])[kind]}

    def test_data_uri_delimiters_may_be_escaped_or_html_quotes(self):
        inner = "data:image/svg+xml,%3Csvg xmlns='h' viewBox='0 0 1 1'%3E%3C/svg%3E"
        escaped = inner.replace("'", "\\'")
        cases = {'html': (f'<i style="mask:url(&quot;{inner}&quot;)"></i>', inner),
                 'js-single': (f"x = '{escaped}';", escaped),
                 'backtick': (f'x = `{inner}`;', inner),
                 'single': (f"x = '{inner.replace(chr(39), '%27')}';", inner.replace("'", '%27'))}
        for name, (text, wanted) in cases.items():
            with self.subTest(name=name):
                self.assertEqual(self.hashes_of('data-uri', 'a.js', text + '\nrest = 1;\n'), {digest(wanted)})

    def test_data_uri_without_closing_quote_runs_to_the_end_but_an_unquoted_one_does_not(self):
        self.assertEqual(self.hashes_of('data-uri', 'a.js', 'x = "data:image/png;base64,AAAA\nmore'),
                         {digest('data:image/png;base64,AAAA more')})
        self.assertEqual(self.hashes_of('data-uri', 'a.css', 'a{b:url(data:image/png;base64,AAAA)}\nc{d:e}\n'),
                         {digest('data:image/png;base64,AAAA')})
        self.assertEqual(self.hashes_of('data-uri', 'a.js', 'x = data:image/png;base64,AAAA;\nnext\n'),
                         {digest('data:image/png;base64,AAAA;')})

    def test_repeated_tag_and_data_uri_heads_stay_linear(self):
        """An unfinished head again and again. Four times the text may take up to eight times as long, sixteen would be quadratic: the ratio
        does not depend on the machine. The best of three runs counts."""
        def seconds(piece, length):
            text = (piece * length)[:length]
            runs = []
            for _ in range(3):
                start = time.process_time()
                check.text_hits('a.js', text)
                runs.append(time.process_time() - start)
            return min(runs)

        for piece in ('data:image', '<svg', '<script '):
            with self.subTest(piece=piece):
                short, long = seconds(piece, 60_000), seconds(piece, 240_000)
                self.assertLess(long, max(8 * short, 0.02))
                self.assertLess(long, 30)

    def test_self_closing_and_stray_svg_tags_are_read_right(self):
        self.assertEqual(self.hashes_of('inline-svg', 'a.html', '<p><svg width="1"/></p>'), {digest('<svg width="1"/>')})
        nested = '<svg><svg/><path/></svg>'
        self.assertEqual(self.hashes_of('inline-svg', 'a.html', f'<p>{nested}</p>'), {digest(nested)})
        icon = '<svg viewBox="0 0 1 1"><path/></svg>'
        self.assertEqual(self.hashes_of('inline-svg', 'a.html', f'</svg> text {icon}'), {digest(icon)})

    def test_svg_closed_in_several_branches_is_hashed_up_to_each_closing_tag(self):
        template = 'const s = `<svg viewBox="0 0 1 1">`; if (a) { s += "%s</svg>"; } else if (b) { s += "%s</svg>"; } else { s += "%s</svg>"; }\n'
        self.write('a.js', (template % ('M1', 'M2', 'M3')).encode())
        printed = json.loads(self.run_check('--hashes')[1])['inline-svg']
        self.assertEqual(len(printed), 3)
        entry = {'kind': 'inline-svg', 'source': 'icons', 'licence': 'UNCONFIRMED', 'confirmed': False, 'items': printed}
        self.write_records([record('assets/logo.png', IMAGE)], text=[entry])
        self.assertNotIn('unknown', self.assert_clean())
        self.write('a.js', (template % ('M1', 'M2', 'M9')).encode())
        self.assert_finding('FAIL: unknown inline-svg', '--release')

    def test_external_import_in_an_mjs_module_is_found(self):
        self.write('scripts/m.mjs', b'import lib from "https://cdn.example.test/m.js";\n')
        self.assert_finding('(external-ref)')

    def test_python_record_without_module_exits_2_with_a_message(self):
        self.write_records([record('assets/logo.png', IMAGE)], python=[{'package': 'x', 'source': 's', 'licence': 'MIT'}])
        out = self.assert_finding('"module" is required', code=2)
        self.assertNotIn('Traceback', out)

    def test_python_record_used_only_by_a_requirement_gets_the_licence_check_too(self):
        self.write('requirements.txt', b'evilgpl==1.0\n')
        for licence, message in (('GPL-3.0-only', 'Python licence not allowed (GPL-3.0-only): evilgpl'),
                                 (None, 'python record without source or licence: evilgpl')):
            with self.subTest(licence=licence):
                entry = {'module': 'evilgpl', 'package': 'evilgpl', 'source': 's'}
                self.write_records([record('assets/logo.png', IMAGE)], python=[{**entry, **({'licence': licence} if licence else {})}])
                self.assert_finding(message)
                self.assert_finding(message, '--release')

    def test_python_record_is_used_when_a_requirement_names_it(self):
        self.write('requirements.txt', b'flask==3.0\n')
        entry = {'module': 'flask', 'package': 'Flask', 'source': 's', 'licence': 'MIT'}
        self.write_records([record('assets/logo.png', IMAGE)], python=[entry])
        self.assert_clean()

    def test_comment_text_after_from_is_not_an_external_load(self):
        self.write('src/mod.mjs', b'// Pull handling: from "// Ziehen:" to the end\nconst a = 1;\n')
        self.assert_clean()

    def test_svg_in_an_mjs_module_is_found(self):
        self.write('scripts/kopf.mjs', f'export const icon = `{SVG}`;\n'.encode())
        self.assertIn('WARNING: unknown inline-svg', self.assert_clean())

    def test_unconfirmed_hashed_record_is_listed_for_release(self):
        self.write('index.html', PAGE)
        self.write_records([record('assets/logo.png', IMAGE)], text=[hashed_record('inline-svg', SVG, 'index.html')])
        self.assertIn('WARNING: UNCONFIRMED origin: inline-svg', self.assert_clean())
        self.assert_finding('FAIL: UNCONFIRMED origin: inline-svg', '--release')

    def test_data_uri_needs_content_after_the_comma(self):
        self.write('assets/x.js', b'if (s.startsWith("data:image/")) { y = "data:font/"; }\n')
        self.assertNotIn('unknown', self.assert_clean())

    def test_hashes_option_prints_records_that_cover_the_tree(self):
        self.write('index.html', PAGE + PAGE)
        self.write('assets/x.css', STYLE)
        code, out = self.run_check('--hashes')
        self.assertEqual(code, 0, out)
        printed = json.loads(out)
        self.assertEqual(printed['inline-svg'], [{'sha256': digest(SVG), 'paths': ['index.html']}])
        self.assertEqual(printed['data-uri'], [{'sha256': digest(DATA_URI_TEXT), 'paths': ['assets/x.css']}])
        entries = [{'kind': kind, 'source': 'icons', 'licence': 'UNCONFIRMED', 'confirmed': False, 'items': items}
                   for kind, items in printed.items()]
        self.write_records([record('assets/logo.png', IMAGE)], text=entries)
        self.assertNotIn('unknown', self.assert_clean())

    def test_new_foreign_svg_fails_the_release_when_everything_else_is_confirmed(self):
        self.write('index.html', PAGE)
        confirmed = hashed_record('inline-svg', SVG, 'index.html', licence='AGPL-3.0-or-later', confirmed=True)
        self.write_records([record('assets/logo.png', IMAGE)], text=[confirmed])
        self.assert_clean('--release')
        self.write('new.html', b'<svg viewBox="0 0 2 2"></svg>')
        self.assert_finding('FAIL: unknown inline-svg', '--release')

if __name__ == '__main__':
    unittest.main()

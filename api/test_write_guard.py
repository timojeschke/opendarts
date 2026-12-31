# SPDX-License-Identifier: AGPL-3.0-or-later
"""Guard: a statement the guard recognises as writing checks first that the account still carries its name, or its function is
reviewed below.

A request can wait between the session check and its write, and the account can be renamed meanwhile (api/rename.py). Creating a row
under the former name then fails or stores data nobody owns any more; changing or deleting finds no row, but the answer claims it did.
So each such statement stands after `require_account` in the same transaction, in the same block or an outer one, or its function
is listed with the reason. Every statement that begins neither like a writing one nor like one known to write no row is listed
too, and so is every script.

Limits, not detected: a method reached through another name (`run = db.execute`, `map`, `getattr`); a new caller of a listed
helper; a listed function whose statement is replaced by another of the same kind; a check that runs only under a condition
(`flag and ...`, a lambda nobody calls) or names another account; a BEGIN or COMMIT inside a nested block, which does not end
a check of the outer one; a ROLLBACK; code in files named test_*.py, which are not read.

  python3 -m unittest discover -s api
"""
import ast
import collections
import pathlib
import re
import tempfile
import unittest

CREATES = re.compile(r'\s*(INSERT|REPLACE)\b', re.IGNORECASE)
CHANGES = re.compile(r'\s*(UPDATE|DELETE)\b', re.IGNORECASE)
HARMLESS = re.compile(r'\s*(SELECT|PRAGMA|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE|CREATE)\b', re.IGNORECASE)
TRANSACTION_EDGE = re.compile(r'\s*(BEGIN|COMMIT)\b', re.IGNORECASE)   # a check before it no longer holds
CREATE, CHANGE = 'creates a row', 'changes or deletes rows'
EXECUTES = {'execute', 'executemany', 'executescript'}
UNREADABLE = 'statement the guard cannot classify'

NO_ACCOUNT = 'the statement does not depend on the account of a session'
NO_EFFECT = 'finds no row under a former name; the next request answers signed out'
READ_AGAIN = 'the account, code or match is read in the same transaction, here or by the caller'
READS = 'only reads'
SCHEMA = 'builds or migrates the schema at start, before a request is served'
OWN_TRANSACTION = 'runs in the transaction of the rename itself'
OTHER_RESOLVED = 'an own former name finds no row; the name of another account from the path is resolved under the write lock'
FAILED_COUNTER = ('writes the failed sign-in counter under the account name; a row under a former name harms nothing: '
                  'no foreign key, removed by age')
RESET_CODE = ('writes under the mail address; `forgot_password` reads the account before the transaction, so a code issued across '
              'a rename expires unused and a new one is needed; a registration has no account yet')
# function: (number of creating statements, why they need no `require_account`)
REVIEWED = {
    'darts_api migriere': (1, NO_ACCOUNT),
    'darts_api write_game': (4, '`save_game` resolves the names again under the write lock and refuses a difference; '
                                '`online`, the other caller, reads the match under that lock'),
    'darts_api check_captcha': (1, NO_ACCOUNT),
    'darts_api write_dummy': (1, NO_ACCOUNT),
    'darts_api issue_code': (1, RESET_CODE),
    'darts_api create_invitation': (1, READ_AGAIN),
    'darts_api create_account': (1, 'creates the account'),
    'darts_api sitzung_anlegen': (1, 'the callers read or change the account in the same transaction'),
    'darts_api password_with_lock': (1, FAILED_COUNTER),
    'darts_api confirm_registration': (1, 'creates the account'),
    'gast migriere': (1, NO_ACCOUNT),
    'key_figures mark_active': (1, NO_ACCOUNT),
    'online event': (1, 'the callers read the match of the account under the write lock'),
    'online invite': (1, 'the friendship is read under the write lock'),
    'profil migriere': (1, NO_ACCOUNT),
    'profil dispatch': (1, 'the declined request is read under the write lock'),
    'rename rename_account': (1, OWN_TRANSACTION),
    'rename _move_friendships': (1, OWN_TRANSACTION),
    'trainingsdaten migriere': (1, NO_ACCOUNT),
    'trainingsdaten remove_rows_from_db': (1, NO_ACCOUNT),
    'trainingsdaten record_after_checks': (1, 'the consents of both accounts are read again under the write lock'),
}
# function: (number of changing or deleting statements, why they need no `require_account`)
REVIEWED_CHANGES = {
    'darts_api dispatch': (3, NO_EFFECT),
    'darts_api set_language': (1, NO_EFFECT),
    'darts_api sign_out_device': (1, NO_EFFECT),
    'gast revoke': (2, NO_EFFECT),
    'gast end_approval': (1, OTHER_RESOLVED),
    'key_figures mark_active': (1, NO_EFFECT),
    'profil dispatch': (6, OTHER_RESOLVED),
    'profil revoke_invitations': (1, NO_EFFECT),
    'darts_api anonymise_participation': (4, READ_AGAIN),
    'darts_api change_account': (10, READ_AGAIN),
    'darts_api change_password': (4, READ_AGAIN),
    'darts_api create_invitation': (1, READ_AGAIN),
    'darts_api login': (1, READ_AGAIN),
    'darts_api new_password': (5, READ_AGAIN),
    'darts_api pair': (1, READ_AGAIN),
    'darts_api purge_account': (11, READ_AGAIN),
    'darts_api redeem_code': (3, READ_AGAIN),
    'darts_api redeem_invitation': (4, READ_AGAIN),
    'darts_api reset_password': (3, READ_AGAIN),
    'darts_api still_current': (1, READ_AGAIN),
    'online _close': (1, READ_AGAIN),
    'online _save': (2, READ_AGAIN),
    'online change_status': (1, READ_AGAIN),
    'online dart': (1, READ_AGAIN),
    'online leave_all': (2, READ_AGAIN),
    'trainingsdaten delete_account_rows': (1, READ_AGAIN),
    'darts_api check_captcha': (1, NO_ACCOUNT),
    'darts_api forget_expired': (2, NO_ACCOUNT),
    'darts_api forget_failed_logins': (1, NO_ACCOUNT),
    'darts_api issue_code': (3, RESET_CODE),
    'darts_api password_with_lock': (2, FAILED_COUNTER),
    'darts_api replace_data': (1, NO_ACCOUNT),
    'darts_api session': (1, NO_ACCOUNT),
    'darts_api sitzung_anlegen': (2, NO_ACCOUNT),
    'online _abort_inactive': (1, NO_ACCOUNT),
    'online _delete': (2, NO_ACCOUNT),
    'trainingsdaten clear_reused_id': (1, NO_ACCOUNT),
    'trainingsdaten record_after_checks': (1, NO_ACCOUNT),
    'trainingsdaten remove_listed_batch': (1, NO_ACCOUNT),
    'trainingsdaten remove_rows_from_db': (2, NO_ACCOUNT),
    'darts_api main': (3, 'command line of the operator'),
    'rename _move_friendships': (1, OWN_TRANSACTION),
    'rename _move_json': (4, OWN_TRANSACTION),
    'rename rename_account': (3, OWN_TRANSACTION),
}
# function: (number of scripts and of statements whose beginning the guard cannot read or does not know, what they do)
REVIEWED_UNREADABLE = {
    'darts_api stored_game_bytes': (2, READS),
    'darts_api online_match_bytes': (2, READS),
    'darts_api migriere': (7, SCHEMA),
    'darts_api check_domain': (1, READS),
    'darts_api game_list': (1, READS),
    'gast migriere': (1, SCHEMA),
    'key_figures _count': (1, READS),
    'online migriere': (2, SCHEMA),
    'online select_matches': (1, READS),
    'profil migriere': (1, SCHEMA),
    'rename migriere': (1, SCHEMA),
    'rename rename_account': (2, OWN_TRANSACTION),
    'rename _move_json': (1, READS),
    'trainingsdaten add_missing_columns': (2, SCHEMA),
    'trainingsdaten migriere': (1, SCHEMA),
}


def leading_text(node):
    """The beginning of an SQL expression as far as it is written out, '' if it starts with a variable."""
    if isinstance(node, ast.Constant):
        return node.value if isinstance(node.value, str) else ''
    if isinstance(node, ast.JoinedStr):
        return leading_text(node.values[0]) if node.values else ''
    if isinstance(node, ast.BinOp):
        return leading_text(node.left)
    return ''


def kind_of(sql):
    """None for a statement known to write no row. A text that starts with a variable is '' here and so unreadable."""
    if CREATES.match(sql):
        return CREATE
    if CHANGES.match(sql):
        return CHANGE
    return None if HARMLESS.match(sql) else UNREADABLE


def called(call):
    return getattr(call.func, 'attr', getattr(call.func, 'id', ''))


def inner_blocks(statement):
    blocks = [getattr(statement, field, None) for field in ('body', 'orelse', 'finalbody')]
    parts = [*getattr(statement, 'handlers', []), *getattr(statement, 'cases', [])]
    return [block for block in blocks if isinstance(block, list)] + [part.body for part in parts]


def calls_outside(statement, blocks):
    inner = {id(node) for block in blocks for part in block for node in ast.walk(part)}
    return [node for node in ast.walk(statement) if isinstance(node, ast.Call) and id(node) not in inner]


def unchecked_statements(block, function='', checked=False):
    """(function, kind) of each writing or unreadable statement that no `require_account` precedes in its transaction,
    and of every script: it commits first and may hold several statements."""
    for statement in block:
        blocks = inner_blocks(statement)
        if isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef)):
            yield from unchecked_statements(statement.body, statement.name)
            continue
        for call in calls_outside(statement, blocks):
            if called(call) == 'require_account':
                checked = True
            elif called(call) in EXECUTES and call.args:
                sql, script = leading_text(call.args[0]), called(call) == 'executescript'
                if TRANSACTION_EDGE.match(sql):
                    checked = False
                kind = UNREADABLE if script else kind_of(sql)
                if kind and (script or not checked):
                    yield function, kind
        for inner in blocks:
            yield from unchecked_statements(inner, function, checked)


def found_in(source, module='module'):
    return [(f'{module} {function}', kind) for function, kind in unchecked_statements(ast.parse(source).body)]


def scan(folder):
    return [entry for path in sorted(folder.rglob('*.py')) if not path.name.startswith('test_')
            for entry in found_in(path.read_text(encoding='utf-8'), path.relative_to(folder).with_suffix('').as_posix())]


class TestEveryWrite(unittest.TestCase):
    maxDiff = None

    @classmethod
    def setUpClass(cls):
        cls.found = scan(pathlib.Path(__file__).parent)

    def assert_reviewed(self, kind, reviewed, advice):
        found = collections.Counter(function for function, found in self.found if found == kind)
        self.assertEqual(dict(found), {function: count for function, (count, _) in reviewed.items()}, advice)

    def test_every_new_row_is_checked_or_reviewed(self):
        self.assert_reviewed(CREATE, REVIEWED, 'call require_account after BEGIN IMMEDIATE, or add the function with its reason')

    def test_every_change_is_checked_or_reviewed(self):
        self.assert_reviewed(CHANGE, REVIEWED_CHANGES, 'call require_account after BEGIN IMMEDIATE, or add the function with its reason')

    def test_every_unreadable_statement_is_reviewed(self):
        self.assert_reviewed(UNREADABLE, REVIEWED_UNREADABLE, 'does it create rows? then it needs require_account')


class TestTheGuardItself(unittest.TestCase):
    INSERT = "db.execute('INSERT INTO t VALUES(?)', (name,))"
    CHECK = "app.require_account(db, name)"

    def findings(self, *lines):
        return found_in('\n'.join(['def route(db, name):', *('    ' + line for line in lines)]))

    def test_insert_without_a_check_is_found(self):
        cases = {
            'plain': [self.INSERT],
            'check comes later': [self.INSERT, self.CHECK],
            'check only in another branch': ['if name:', '    ' + self.CHECK, 'else:', '    ' + self.INSERT],
            'check only in an earlier branch': ['if name:', '    ' + self.CHECK, self.INSERT],
            'inside try': ['try:', '    ' + self.INSERT, 'finally:', '    return'],
            'in the handler': ['try:', '    return', 'except ValueError:', '    ' + self.INSERT],
            'as a condition': ["if db.execute('REPLACE INTO t VALUES(1)').rowcount:", '    return'],
            'formatted text': ["db.execute(f'insert into {name} VALUES(1)')"],
            'joined text': ["db.execute('INSERT INTO ' + name)"],
        }
        for case, lines in cases.items():
            with self.subTest(case):
                self.assertEqual(self.findings(*lines), [('module route', CREATE)])

    def test_change_and_deletion_without_a_check_are_found(self):
        found = self.findings("db.execute('UPDATE t SET a=1')", "db.executemany('DELETE FROM t WHERE a=?', rows)")
        self.assertEqual(found, [('module route', CHANGE)] * 2)

    def test_checked_insert_and_other_statements_are_not_found(self):
        cases = {
            'check before': [self.CHECK, self.INSERT],
            'check in the outer block': [self.CHECK, 'if name:', '    ' + self.INSERT],
            'reading': ["db.execute('SELECT 1')"],
        }
        for case, lines in cases.items():
            with self.subTest(case):
                self.assertEqual(self.findings(*lines), [])

    def test_statement_from_a_variable_is_found(self):
        self.assertEqual(self.findings('db.execute(statement)', 'db.execute(f"{name} INTO t")'), [('module route', UNREADABLE)] * 2)

    def test_statement_with_another_beginning_is_found(self):
        cases = {
            'common table expression': "db.execute('WITH q AS (SELECT 1) INSERT INTO t SELECT * FROM q')",
            'leading comment': "db.execute('/* new */ INSERT INTO t VALUES(1)')",
            'leading line comment': "db.execute('-- new\\nDELETE FROM t')",
            'leading semicolon': "db.execute('; INSERT INTO t VALUES(1)')",
            'schema change': "db.execute('ALTER TABLE t ADD COLUMN a')",
            'longer word': "db.execute('SELECTED')",
        }
        for case, line in cases.items():
            with self.subTest(case):
                self.assertEqual(self.findings(line), [('module route', UNREADABLE)])

    def test_reading_and_transaction_statements_are_not_found(self):
        for word in ('select 1', 'PRAGMA foreign_keys', 'BEGIN IMMEDIATE', 'COMMIT', 'ROLLBACK', 'SAVEPOINT a', 'RELEASE a',
                     '  CREATE TABLE t(a)'):
            with self.subTest(word):
                self.assertEqual(self.findings(f'db.execute({word!r})'), [])

    def test_script_is_always_found(self):
        cases = {
            'writing after a harmless beginning': ["db.executescript('BEGIN; INSERT INTO t VALUES(1); COMMIT;')"],
            'starting like a creating statement': ["db.executescript('INSERT INTO t VALUES(1);')"],
            'from a variable': ['db.executescript(script)'],
            'after a check, which its own commit ends': [self.CHECK, "db.executescript('DELETE FROM t')"],
        }
        for case, lines in cases.items():
            with self.subTest(case):
                self.assertEqual(self.findings(*lines), [('module route', UNREADABLE)])

    def test_check_counts_only_for_the_transaction_it_stands_in(self):
        begin, commit = "db.execute('BEGIN IMMEDIATE')", "db.execute('COMMIT')"
        cases = {
            'check before the transaction': [self.CHECK, begin, self.INSERT],
            'write after the commit': [begin, self.CHECK, commit, self.INSERT],
            'second transaction': [begin, self.CHECK, commit, begin, self.INSERT, commit],
        }
        for case, lines in cases.items():
            with self.subTest(case):
                self.assertEqual(self.findings(*lines), [('module route', CREATE)])
        self.assertEqual(self.findings(begin, self.CHECK, self.INSERT, commit), [])

    def test_modules_in_subfolders_are_read_and_test_files_are_not(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = pathlib.Path(tmp)
            (folder / 'part').mkdir()
            for name in ('part/store.py', 'part/test_store.py'):
                (folder / name).write_text(f'def route(db, name):\n    {self.INSERT}\n', encoding='utf-8')
            self.assertEqual(scan(folder), [('part/store route', CREATE)])


if __name__ == '__main__':
    unittest.main()

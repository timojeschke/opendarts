#!/usr/bin/env python3
"""Fail when a pushed commit message is not English (decision 17 Dec 2026: the whole repo is English).

Reads the push payload's commits from the environment variable COMMITS (JSON list with "id" and "message").
A message counts as German if it contains umlauts/ß or common German function words.
Exit 0 = all English, 1 = German message found, 2 = payload missing or malformed.
"""
import json
import os
import re
import sys

GERMAN_LETTERS = re.compile(r'[äöüÄÖÜß]')
GERMAN_WORDS = re.compile(r'\b(?:und|nicht|der|das|für|mit|ist|wird|auf|bei|nach|oder|wenn|jetzt|keine?|beim|zum|zur|statt)\b', re.I)
TRAILER = re.compile(r'^(?:Co-Authored-By|Claude-Session|Signed-off-by):', re.I)


def german_lines(message):
    body = [line for line in message.splitlines() if not TRAILER.match(line)]
    return [line for line in body if GERMAN_LETTERS.search(line) or GERMAN_WORDS.search(line)]


def main():
    try:
        commits = json.loads(os.environ['COMMITS'])
    except (KeyError, json.JSONDecodeError) as err:
        print(f'COMMITS payload missing or malformed: {err}', file=sys.stderr)
        return 2
    found = [(c['id'][:7], line) for c in commits or [] for line in german_lines(c['message'])]
    for sha, line in found:
        print(f'{sha}: not English: {line[:120]}')
    print('commit messages: English' if not found else f'commit messages: {len(found)} German line(s)')
    return 1 if found else 0


if __name__ == '__main__':
    sys.exit(main())

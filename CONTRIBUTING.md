# Contributing to OpenDarts

Thank you for helping. Small, focused pull requests are easiest to review. For larger changes, please open an issue first.

## Build and test

Requirements: Python 3.13, Node.js 26.

```bash
npm ci --ignore-scripts
node scripts/build.mjs                                          # writes dist/
node --test tests/*.test.mjs                                    # web tests
python3 -m unittest discover -s api -p 'test_*.py'              # API tests
node --test tests/regelmodell/*.test.mjs                        # model of the game rules
python3 -m unittest discover -s tools/erkennung-emulator -p 'test_*.py'   # emulator of a recognition service
python3 -m unittest discover -s scripts -p 'test_*.py'          # licence check
```

The API uses the Python standard library, plus Pillow for images. Please do not add dependencies without discussing them in an issue.

## Language

- Code, comments and commit messages are in English.
- User interface texts come in German and English. Add both when you add or change a text.
- Parts of the code base are still in German: test names, some file names and identifiers, most paths and fields of the API, database columns, commands, environment variables and a few code comments. Translations are welcome.

## Licence

OpenDarts is licensed under the AGPL-3.0-or-later. By submitting a contribution, you agree that it is licensed under the same terms.

## Security problems

Please do not report them in public issues. See [SECURITY.md](SECURITY.md).

#!/usr/bin/env python3
"""Throw boxes under the score in a real browser (Playwright) on all 15 game pages.
Usage: python3 tests/e2e_throw_boxes.py [repo-root] [--browser chromium|webkit]   (prints one JSON line at the end, exit 0 only without findings).
The words come from the page's own functions. Checks: nothing leaves a box or comes closer than 3 px to its edge (numbers, words,
the box in correction), the six pages with words set the word under the number at 10 px or more, the other nine keep it beside the
number, and on the six pages a tap on a box still starts the correction after real throws.
Static server on 127.0.0.1 (own free port, ended at the end), the API is a browser stub, random numbers are fixed."""
import argparse, json, signal, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from page_server import page_server

WORD_PAGES = "doppelrunde bobs27 killer shanghai cricket atc".split()
VALUE_PAGES = "x01 baseball halveit 100darts t20 61 121 random leiter170".split()
SIZES = [(320, 568), (360, 740), (390, 844), (430, 932), (768, 1024), (820, 1180), (1024, 768), (1180, 820), (1280, 1024), (1366, 768), (1920, 1080)]
TAP_SIZES = [(390, 844), (1280, 1024)]
FLAT = (844, 390)   # phone landscape: flat boxes without the word
PHONE_WIDTH = 560
MIN_GAP = 3
MIN_WORD_PX = 10
# the start name, a long name and the widest letter at every length the name input takes
NAMES = ["Spieler 2", "Maximilian-Alexander Kr"] + ["W" * n for n in range(1, 25)]
LOW_BOX = 44
FIXED_RANDOM = "(() => { let s = 7; Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647 })()"

# number and word of a box, written the way the page's own display code writes them
NUMBERS = "['T20','D20','M20','BULL'].concat([{n:25,m:2},{n:25,m:1},{n:0,m:0},{n:20,m:3}].map(anzeige))"
DOUBLES = "[Sprache.t('GETROFFEN'), ...[1,18,20,25].map(n => Sprache.t('AUF {d}', {d: dName(n)}))]"
WORDS = {
    "doppelrunde": DOUBLES,
    "bobs27": DOUBLES,
    "killer": "[evText([{art:'killer'}]), Sprache.t('ZAHL {zahl}', {zahl: 20}), Sprache.t('VERGEBEN'), Sprache.t('NOCHMAL'),"
              " ...NAMES.flatMap(name => [[{art:'raus', wer:{name}}], [{art:'treffer', wer:{name}, n:3}]])]",
    "shanghai": "[evText([{art:'shanghai'}]), evText([{art:'punkte', n:180}])]",
    "cricket": "[{tot:1},{zu:1},{punkte:180},{marks:1},{marks:3}].map(evText)",
    "atc": "[evText([{art:'fertig'}]), evText([{art:'weiter', n:3}])]",
    "x01": "['60']", "61": "['60']", "121": "['60']", "random": "['60']", "leiter170": "['60']",
    "t20": "[SPIEL.wurfKlein({n:20,m:3,w:-20})]", "halveit": "[SPIEL.wurfKlein({n:20,m:3,w:60})]",
    "100darts": "[SPIEL.wurfKlein({n:20,m:3,w:60})]", "baseball": "[evText([{art:'runs', n:3}])]",
}

# writes every number with every word into the three boxes and reports what leaves a box; also the box in correction
MEASURE = """([numbers, words, wordPage, minGap, lowBox, flat]) => {
  const boxes = [...document.querySelectorAll('#wuerfe .wurf')], bad = new Set();
  let smallest = 99;
  const inside = (box, el, label) => {
    const range = document.createRange(); range.selectNodeContents(el);
    const b = box.getBoundingClientRect(), text = range.getBoundingClientRect(), own = el.getBoundingClientRect();
    const gap = Math.min(text.left - b.left, b.right - text.right, own.top - b.top, b.bottom - own.bottom);
    if (gap < minGap - 0.05) bad.add(label + ' comes to ' + gap.toFixed(1) + ' px of the box edge');
  };
  boxes.forEach((box, i) => {
    const b = box.querySelector('b'), small = box.querySelector('small');
    const write = word => {
      if (Array.isArray(word)) {   // events with a player name: the page's own writer marks the word, without it only the text is set
        if (typeof evZeigen === 'function') evZeigen(small, word); else small.textContent = evText(word);
        return;
      }
      small.textContent = word; small.classList.remove('wurf-name', 'wurf-lang');
    };
    for (const word of words) for (const number of numbers) {
      box.className = 'wurf'; b.textContent = number; write(word);
      const shown = getComputedStyle(small).display !== 'none', at = 'box ' + (i + 1) + ' "' + number + ' ' + small.textContent + '"';
      const dropped = getComputedStyle(b).display === 'none';
      if (flat) {   // flat boxes keep the number alone
        if (shown) bad.add(at + ': flat box shows the word');
        if (dropped) bad.add(at + ': flat box has no number');
        continue;
      }
      if (dropped && !(small.classList.contains('wurf-lang') && box.clientHeight <= lowBox)) bad.add(at + ': number hidden');
      if (!dropped) inside(box, b, at + ': number');
      if (!shown) { bad.add(at + ': word hidden'); continue }
      inside(box, small, at + ': word');
      smallest = Math.min(smallest, parseFloat(getComputedStyle(small).fontSize));
      const over = b.getBoundingClientRect(), under = small.getBoundingClientRect();
      if (dropped) continue;
      if (wordPage && under.top < over.bottom - 1) bad.add(at + ': word is not under the number');
      if (!wordPage && under.left < over.right - 1) bad.add(at + ': value is not beside the number');
    }
    if (flat || !wordPage) return;
    box.className = 'wurf korr'; b.textContent = 'BULL'; write(words[0]);
    inside(box, b, 'box ' + (i + 1) + ' in correction: number');
  });
  boxes.forEach(box => { box.className = 'wurf'; box.querySelectorAll('b,small').forEach(e => { e.textContent = '' }) });
  return { bad: [...bad], smallest };
}"""

REMOVE_START = "() => { document.documentElement.classList.remove('vorstart'); document.querySelectorAll('.schleier,#setup').forEach(e => e.remove()) }"


class Checks:
    def __init__(self, browser, base):
        self.browser, self.base = browser, base
        self.findings, self.smallest_phone_word = [], 99.0

    def open_page(self, page_name, lang, size, **context):
        ctx = self.browser.new_context(viewport={"width": size[0], "height": size[1]}, locale={"de": "de-DE", "en": "en-GB"}[lang],
                                       reduced_motion="reduce", **context)
        page = ctx.new_page()
        page.add_init_script(FIXED_RANDOM)
        page.route("**/api/**", lambda r: r.fulfill(status=200, content_type="application/json", body="{}"))
        page.route("http://localhost:318*/**", lambda r: r.abort())
        page.goto(self.base + page_name + ".html?kamera=0")
        page.wait_for_function("window.EINST_B", timeout=30000)
        page.wait_for_timeout(300)
        return ctx, page

    def measure_page(self, page_name, lang):
        ctx, page = self.open_page(page_name, lang, SIZES[0])
        page.evaluate(REMOVE_START)
        page.evaluate("names => { window.NAMES = names }", NAMES)
        numbers = page.evaluate("[...new Set(%s)]" % NUMBERS)
        words = page.evaluate(WORDS[page_name])
        for size in SIZES:
            page.set_viewport_size({"width": size[0], "height": size[1]})
            page.wait_for_timeout(150)
            # on phones the statistics tab sizes the boxes differently
            tabs = [False, True] if page.evaluate("getComputedStyle(document.querySelector('.b-tabs')).display !== 'none'") else [False]
            for statistics in tabs:
                page.evaluate("on => document.body.classList.toggle('b-stat', on)", statistics)
                got = page.evaluate(MEASURE, [numbers, words, page_name in WORD_PAGES, MIN_GAP, LOW_BOX, False])
                where = "%s %s %dx%d%s" % (page_name, lang, *size, " statistics" if statistics else "")
                self.findings += [where + ": " + text for text in got["bad"]]
                if page_name in WORD_PAGES and size[0] <= PHONE_WIDTH:
                    self.smallest_phone_word = min(self.smallest_phone_word, got["smallest"])
                    if got["smallest"] < MIN_WORD_PX:
                        self.findings.append("%s: word at %.1f px" % (where, got["smallest"]))
        page.set_viewport_size({"width": FLAT[0], "height": FLAT[1]})
        page.wait_for_timeout(150)
        got = page.evaluate(MEASURE, [numbers[:1], words, page_name in WORD_PAGES, MIN_GAP, LOW_BOX, True])
        self.findings += ["%s %s %dx%d: %s" % (page_name, lang, *FLAT, text) for text in got["bad"]]
        ctx.close()

    def tap_to_correct(self, page_name, size):
        ctx, page = self.open_page(page_name, "de", size, has_touch=True)
        page.tap("#sLos")
        page.wait_for_timeout(500)
        board = page.locator("#board").bounding_box()
        centre = (board["x"] + board["width"] / 2, board["y"] + board["height"] / 2)
        page.touchscreen.tap(*centre)
        page.wait_for_timeout(500)
        first = page.locator("#wuerfe .wurf").first
        number, word = first.locator("b").inner_text(), first.locator("small").text_content()
        first.tap()
        page.wait_for_timeout(300)
        where = "%s %dx%d" % (page_name, *size)
        if not number:
            self.findings.append(where + ": the throw on the board does not reach the first box")
        elif "korr" not in first.get_attribute("class").split():
            self.findings.append(where + ": a tap on the box '%s %s' does not start the correction" % (number, word))
        ctx.close()


def main():
    from playwright.sync_api import sync_playwright
    parser = argparse.ArgumentParser()
    parser.add_argument("repo", nargs="?", default=str(Path(__file__).resolve().parent.parent))
    parser.add_argument("--browser", choices=["chromium", "webkit"], default="chromium")
    args = parser.parse_args()
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))   # `timeout` sends SIGTERM; without this the server cleanup is skipped
    with page_server(Path(args.repo).resolve()) as base, sync_playwright() as p:
        browser = getattr(p, args.browser).launch()
        checks = Checks(browser, base)
        for page_name in WORD_PAGES + VALUE_PAGES:
            for lang in ("de", "en"):
                checks.measure_page(page_name, lang)
        for page_name in WORD_PAGES:
            for size in TAP_SIZES:
                checks.tap_to_correct(page_name, size)
        browser.close()
    print(json.dumps({"befunde": checks.findings, "kleinstes_wort_handy": checks.smallest_phone_word}, ensure_ascii=False))
    sys.exit(1 if checks.findings else 0)


if __name__ == "__main__":
    main()

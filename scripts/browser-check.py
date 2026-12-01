"""Optional read-only browser smoke test. Requires Python Playwright + Chromium.
Run against a local, seeded, production-style application. No account or token mutation.
"""
import sys
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect
base = sys.argv[1] if len(sys.argv)>1 else 'http://127.0.0.1:4000'
url=urlparse(base)
assert url.hostname in ('127.0.0.1','localhost','::1') and url.scheme in ('http','https') and not url.username
with sync_playwright() as p:
    browser=p.chromium.launch(headless=True)
    try:
        for viewport in ({'width':1440,'height':900},{'width':390,'height':844}):
            page=browser.new_page(viewport=viewport)
            errors=[]
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.goto(base,wait_until='domcontentloaded')
            expect(page.get_by_text('Overview',exact=True).first).to_be_attached()
            # Mobile sidebar may be collapsed; its navigation must still exist in the DOM.
            if viewport['width']>=1000:
                page.get_by_role('button',name='Book a token',exact=True).first.click()
                expect(page.get_by_label('Full name')).to_be_visible()
                expect(page.get_by_label('Government office')).to_be_visible()
                page.get_by_role('button',name='Track token',exact=True).first.click()
                expect(page.get_by_label('Private tracking reference')).to_be_visible()
            assert not errors, 'Uncaught browser exception'
            print('PASS: browser navigation/rendering',viewport)
            page.close()
    finally: browser.close()

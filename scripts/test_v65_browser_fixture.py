"""Real Chromium verification of the acceptance gateway, not the application."""
import sys, shutil
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    executable = shutil.which('chromium')
    b = p.chromium.launch(executable_path=executable, headless=True, args=['--no-sandbox'])
    try:
        page = b.new_page()
        page.goto(sys.argv[1]+'/directions')
        assert page.title() == 'Gateway fixture'
        assert page.evaluate('window.fixtureLoaded') is True
        assert page.evaluate("async()=> (await fetch('/assets/missing.js')).status") == 404
        print('Chromium',b.version,'executed fixture JS, missing asset HTTP 404')
    finally:
        b.close()

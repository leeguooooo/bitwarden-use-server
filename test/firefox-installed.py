"""Temporary unsigned Firefox extension in a disposable CI profile, synthetic vault only."""
import argparse
import json
import os
import pathlib
import secrets
import shutil
import subprocess
import tempfile
import uuid
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.support import expected_conditions as EC

if os.environ.get('GITHUB_ACTIONS') != 'true' or os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted':
    raise SystemExit('Use the isolated GitHub-hosted Firefox workflow.')
parser = argparse.ArgumentParser()
parser.add_argument('--candidate', action='store_true', help='Use the original unsigned Firefox release ZIP')
args = parser.parse_args()
if args.candidate:
    from firefox_candidate import verified_package
    package = verified_package(pathlib.Path.cwd(), os.environ['VERSION'], os.environ['FIREFOX_DIGEST'])
    print('Installing downloaded Firefox ZIP', os.environ['VERSION'], os.environ['FIREFOX_DIGEST'])
ident = 'keytomo@leeguoo.com'
server = subprocess.Popen(['node', 'test/local.mjs'], stdout=subprocess.PIPE, text=True)
try:
    _, _, _, host, _, code = server.stdout.readline().split()
    assert host.startswith('http://127.0.0.1:')
    with tempfile.TemporaryDirectory() as temp:
        if not args.candidate:
            package = pathlib.Path(shutil.make_archive(str(pathlib.Path(temp)/'extension'),'zip','dist/firefox'))
        origin = str(uuid.uuid4())
        options = webdriver.FirefoxOptions()
        options.add_argument('-headless')
        options.set_preference('extensions.webextensions.uuids', json.dumps({ident:origin}))
        # Firefox requires explicit driver consent to open the temporary add-on UI.
        service = Service(executable_path=shutil.which('geckodriver'), service_args=['--allow-system-access'])
        with webdriver.Firefox(options=options, service=service) as driver:
            print('Firefox', driver.capabilities['browserVersion'])
            assert int(driver.capabilities['browserVersion'].split('.')[0]) >= 153
            assert driver.install_addon(str(package),temporary=True) == ident
            driver.get('moz-extension://' + origin + '/index.html')
            wait = WebDriverWait(driver,15)
            def visible(key):
                return wait.until(EC.visibility_of_element_located((By.ID,key)))
            def fill(key,value):
                element = visible(key)
                element.clear()
                element.send_keys(value)
            fill('server',host)
            visible('mode').click()
            visible('setupFields')
            fill('email','demo@example.org')
            password = secrets.token_hex(18)
            fill('pass',password)
            fill('repeat',password)
            fill('code',code)
            visible('submit').click()
            visible('add').click()
            fill('name','Firefox sample')
            fill('user','synthetic')
            fill('secret',secrets.token_hex(12))
            driver.find_element(By.CSS_SELECTOR,'#edit .primary').click()
            wait.until(EC.visibility_of_element_located((By.CSS_SELECTOR,'.row'))).click()
            assert driver.find_element(By.CSS_SELECTOR,'#detail h2').text == 'Firefox sample'
            visible('lock').click()
            visible('pass')
            assert driver.find_element(By.ID,'detail').get_attribute('textContent') == ''
            driver.refresh()
            fill('pass',password)
            visible('submit').click()
            wait.until(EC.visibility_of_element_located((By.CSS_SELECTOR,'.row'))).click()
            assert driver.find_element(By.CSS_SELECTOR,'#detail h2').text == 'Firefox sample'
            visible('lock').click()
            driver.uninstall_addon(ident)
            print('Firefox temporary extension setup, save, lock and reload passed')
finally:
    server.terminate()
    server.wait(8)

"""Run against an isolated demo instance, never a user's stored threads."""
import os
import socket
import subprocess
import tempfile
import time
import urllib.request
from shutil import which

from playwright.sync_api import sync_playwright


def verify(url):
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            executable_path=os.getenv("CHROMIUM_PATH")
            or which("chromium")
            or which("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
        )
        page = browser.new_page(viewport={"width": 1280, "height": 800})
        errors = []
        page.on("pageerror", lambda e: errors.append(e))
        page.goto(url)
        page.wait_for_selector("nav .selected")
        page.fill("textarea", "编写测试")
        page.click("#send")
        page.get_by_text("演示完成", exact=False).first.wait_for(timeout=7000)
        assert page.locator("details").count() == 3

        def click(name):
            page.get_by_role("button", name=name, exact=True).first.click()

        click("置顶")
        click("取消置顶")
        click("从这里分叉")
        back = page.get_by_role("button", name="↖ 返回")
        back.wait_for()
        assert page.locator("details").count() == 3
        page.fill("textarea", "新任务")
        page.click("#send")
        page.get_by_text("新任务", exact=True).wait_for()
        click("旁聊")
        page.get_by_text("旁聊 · 主模型", exact=False).wait_for()
        page.fill("textarea", "独立问题")
        page.click("#send")
        page.get_by_text("旁聊演示", exact=False).wait_for()
        back.click()
        page.wait_for_selector(".user")
        assert "独立问题" not in page.locator("article").inner_text()
        page.click("#settings")
        page.fill("#limit", "25000")
        page.click("#save")
        page.wait_for_selector("dialog", state="hidden")
        page.reload()
        page.get_by_text("25,000 tokens").wait_for(timeout=3000)
        page.set_viewport_size({"width": 390, "height": 844})
        assert page.evaluate("document.documentElement.scrollWidth") == 390
        assert not errors, errors
        print("GUI PASS")


with tempfile.TemporaryDirectory() as home:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    url = f"http://127.0.0.1:{port}"
    env = dict(os.environ, PORT=str(port), ORCHESTRA_HOME=home, ORCHESTRA_DIR="")
    server = subprocess.Popen(["node", "server.js"], env=env)
    try:
        for _ in range(50):
            time.sleep(0.1)
            assert server.poll() is None
            try:
                urllib.request.urlopen(url).close()
                break
            except OSError:
                continue
        else:
            raise RuntimeError("server startup failed")
        verify(url)
    finally:
        server.terminate()
        server.wait()

"""Exercise the generated file on a disconnected browser, without a server."""
import os
from pathlib import Path
from shutil import which

from playwright.sync_api import sync_playwright, expect

html = Path(__file__).resolve().parents[1] / "dist/orchestra-demo.html"
url = "http://127.0.0.1/orchestra-demo.html"
with sync_playwright() as pw:
    browser = pw.chromium.launch(
        executable_path=os.getenv("CHROMIUM_PATH")
        or which("chromium")
        or which("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
    )
    page = browser.new_page(offline=True)
    errors, urls = [], []
    # The managed browser disallows file:// navigation. Supply this one file
    # from disk, with network disabled for everything else.
    page.route(url, lambda route: route.fulfill(path=html, content_type="text/html"))
    page.on("pageerror", lambda e: errors.append(e))
    page.on("request", lambda req: urls.append(req.url))
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)

    def click(label):
        page.get_by_role("button", name=label, exact=True).first.click()

    def send(text):
        page.fill("textarea", text)
        page.click("#send")

    page.goto(url)
    page.wait_for_selector("nav .selected", timeout=5000)
    page.get_by_text("支付幂等", exact=True).click()
    page.click("#send")
    page.get_by_text("已完成", exact=False).first.wait_for(timeout=15000)
    tasks = page.locator("details summary")
    expect(tasks).to_have_count(4)
    expect(tasks.nth(0)).to_contain_text("gpt-6.1-terra")
    expect(tasks.nth(1)).to_contain_text("gpt-6.3-astra")
    tasks.nth(1).click()
    expect(page.locator(".task").nth(1).locator("pre")).to_contain_text("主模型接管")
    click("置顶")
    click("从这里分叉")
    back = page.get_by_role("button", name="↖ 返回")
    back.wait_for()
    send("演示取消任务")
    page.click("#send")
    page.get_by_text("已停止", exact=False).first.wait_for(timeout=5000)
    click("旁聊")
    page.get_by_text("旁聊 · 主模型", exact=False).wait_for(timeout=5000)
    click("为什么这样分配模型？")
    page.click("#send")
    page.get_by_text("已完成", exact=False).first.wait_for(timeout=5000)
    expect(page.locator("article > pre").last).to_contain_text("幂等边界")
    back.click()
    expect(page.locator("article")).not_to_contain_text("为什么这样分配模型？")
    page.click("#settings")
    expect(page.locator("#demo")).to_be_checked()
    expect(page.locator("#demo")).to_be_disabled()
    page.fill("#limit", "22500")
    page.locator("#models .row").nth(1).locator("input[type=text]").first.fill("test-worker")
    page.click("#save")
    expect(page.locator("dialog")).not_to_be_visible()
    page.reload()
    expect(page.locator("#budget")).to_contain_text("22,500")
    expect(page.locator("#title")).to_contain_text("分支")
    expect(page.locator("nav")).to_contain_text("置顶")
    page.click("#settings")
    expect(page.locator("#models .row").nth(1).locator("input[type=text]").first).to_have_value("test-worker")
    assert urls == [url, url], urls
    assert not errors, errors
    print("Offline GUI PASS")
    browser.close()

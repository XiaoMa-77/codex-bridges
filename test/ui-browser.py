"""Real browser UI regression with a synthetic, isolated bridge server.
Run: python test/ui-browser.py (Playwright Chromium, or AGENTBRIDGE_BROWSER_CHANNEL=msedge).
No live models, user records, accounts, or installed service are accessed.
"""
from pathlib import Path
import json, os, re, subprocess, tempfile, time
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]

def run(base):
    cfg = json.loads((base / "preview.json").read_text(encoding="utf-8"))
    url = cfg["origin"] + "/#" + cfg["token"]
    with sync_playwright() as p:
     b=p.chromium.launch(channel=os.environ.get('AGENTBRIDGE_BROWSER_CHANNEL') or None,headless=True)
     page=b.new_page(viewport={'width':1920,'height':1080},device_scale_factor=1);errors=[]
     page.on('pageerror',lambda e:errors.append(str(e)))
     page.goto(url,wait_until='networkidle');page.locator('#title').wait_for(state='visible')
     expect(page.locator('#pointerFX')).to_have_count(0)
     expect(page.locator('#inspectorTimeline')).to_have_count(0)
     assert page.locator('#workspace > #timings').count()==1
     assert page.locator('#inspector > section').evaluate_all('(els)=>els.map(e=>e.id)')==['state','criteria','metadata']
     expect(page.locator('#events')).to_be_visible()
     page.wait_for_timeout(250);page.screenshot(path=str(base/'QA-Classic-Dark.png'))
     # Verify contrast switches in one layout pass and saved theme is applied before regular view code.
     result=page.evaluate("""()=>{document.getElementById('theme').click();return {theme:document.documentElement.dataset.theme,stop:document.documentElement.classList.contains('theme-switching'),duration:getComputedStyle(document.querySelector('#feed')).transitionDuration}}""")
     print('theme',result,flush=True);assert result['theme']=='porcelain' and result['stop'] and result['duration']=='0s'
     page.wait_for_timeout(2300);page.screenshot(path=str(base/'QA-Classic-Light.png'))
     for wd,ht in [(2560,1370),(1920,1080),(1440,900),(1280,800),(1100,800)]:
      page.set_viewport_size({'width':wd,'height':ht});page.wait_for_timeout(350)
      boxes={k:page.locator(k).bounding_box()['height'] for k in ['header','#heading','#presence','article>.bar','#feed']}
      print(wd,ht,boxes,flush=True)
      assert page.evaluate('document.documentElement.scrollWidth-innerWidth')==0
      assert page.locator('#path').is_visible()
      assert page.locator('#heading').bounding_box()['y']>=page.locator('header').bounding_box()['height']-1
      assert 180<=boxes['header']+boxes['#heading']+boxes['#presence']<=260
      assert page.locator('#nextSettings').bounding_box()['height']<=220
      assert page.locator('#metadata dl.roleFacts').count()==2
      for sel in ['#nextSettings dl','#roundMeta']:
       assert page.locator(sel+' dt').count()==4 and page.locator(sel+' dd').count()==4
      metrics=page.locator('#timings .metric:is(.queue,.launch,.first,.run)').evaluate_all("(els)=>els.map(e=>getComputedStyle(e.querySelector('span'),'::before').content)")
      assert len(metrics)==4 and all(x!='none' for x in metrics)
      assert page.locator('#composer').is_visible()
      print('classic layout, model rows compact, 4 timing markers',flush=True)
      panel=page.locator('#inspector').evaluate('(e)=>({height:e.clientHeight,scroll:e.scrollHeight})')
      print('inspector',panel,flush=True)
      assert panel['scroll']<=panel['height']+2, panel
      assert page.locator('#criteriaReview').get_attribute('open') is None
      if wd==1280:page.screenshot(path=str(base/'QA-Classic-1280-Light.png'))
     # Original direct project actions retain their capabilities.
     page.set_viewport_size({'width':1440,'height':900})
     expect(page.locator('#versionsBtn')).to_be_visible();expect(page.locator('#roomBtn')).to_be_visible();expect(page.locator('#theme')).to_be_visible();expect(page.locator('#pause')).to_be_visible()
     page.locator('#roomBtn').click();expect(page.locator('#controls')).to_be_visible()
     page.locator('#controls [data-close]').click()
     page.locator('#versionsBtn').click();expect(page.locator('#filesDialog')).to_be_visible()
     page.locator('#filesDialog [data-close]').click()
     # Actual redesigned dropdowns and role selection, save then restore demo role.
     page.set_viewport_size({'width':1440,'height':900});page.wait_for_timeout(300)
     page.locator('#modelBtn').click();page.locator('#modelDialog').wait_for(state='visible')
     page.wait_for_timeout(300)
     expect(page.locator('#codexModel-trigger')).to_be_enabled()
     expect(page.locator('#modelWorker-trigger')).to_be_visible();assert page.locator('#modelDialog [data-close] svg').evaluate('(e)=>e.getBoundingClientRect().width')==14;page.locator('#modelDialog').screenshot(path=str(base/'QA-Classic-Model.png'))
     page.locator('#codexModel-trigger').click()
     expect(page.locator('#codexModel-trigger')).to_have_attribute('aria-expanded','true')
     page.locator('#modelDialog').screenshot(path=str(base/'QA-Classic-Model-Select.png'))
     page.locator('#codexModel-trigger').press('ArrowDown');page.locator('#codexModel-trigger').press('Enter')
     expect(page.locator('#codexModel-trigger')).to_have_attribute('aria-expanded','false')
     expect(page.locator('#codexModel-trigger')).to_contain_text('gpt-6.2-astra')
     page.locator('#codexModel-trigger').click();page.locator('#codexModel-trigger').press('ArrowUp');page.locator('#codexModel-trigger').press('Enter')
     expect(page.locator('#codexModel-trigger')).to_contain_text('gpt-6.3-astra')
     page.locator('#swapRole').click();expect(page.locator('#modelWorker-trigger')).to_contain_text('Codex 指挥')
     expect(page.locator('#modelStart')).to_be_enabled()
     page.locator('#modelStart').click();expect(page.locator('#modelDialog')).not_to_be_visible(timeout=8000)
     page.wait_for_timeout(1200);expect(page.locator('#nextSettings')).to_contain_text('Antigravity')
     page.locator('#modelBtn').click();page.locator('#modelDialog').wait_for(state='visible')
     expect(page.locator('#modelWorker-trigger')).to_contain_text('Codex 指挥')
     page.locator('#swapRole').click();expect(page.locator('#modelStart')).to_be_enabled();page.locator('#modelStart').click();expect(page.locator('#modelDialog')).not_to_be_visible(timeout=8000)
     page.wait_for_timeout(1100)
     # Recipient custom menu still edits addressing.
     page.locator('#recipient-trigger').click();page.locator('#recipient-trigger').press('ArrowDown');page.locator('#recipient-trigger').press('Enter')
     assert page.locator('#myMessage').input_value().startswith('@')
     page.locator('#myMessage').fill('')
     # One execution-event entry, with all/current scope retained centrally.
     page.locator('#events').click();expect(page.locator('#events')).to_have_attribute('aria-pressed','true')
     expect(page.locator('#scope')).to_be_visible()
     expect(page.locator('#feed')).to_contain_text('检查实验配置')
     page.locator('#scope button').first.click();expect(page.locator('#scope button').first).to_have_attribute('aria-pressed','true')
     expect(page.locator('#feed')).to_contain_text('检查实验配置')
     page.locator('#scope button').last.click();expect(page.locator('#scope button').last).to_have_attribute('aria-pressed','true')
     page.locator('#chat').click();expect(page.locator('#composer')).to_be_visible();expect(page.locator('#scope')).not_to_be_visible()
     page.locator('#inspectorToggle').click();page.wait_for_timeout(320);expect(page.locator('#inspectorToggle')).to_have_attribute('aria-expanded','false')
     page.locator('#inspectorToggle').click();page.wait_for_timeout(320);expect(page.locator('#inspectorToggle')).to_have_attribute('aria-expanded','true')
     page.locator('#criteria .criterion button').first.click();expect(page.locator('#criteria .criterion button').first).to_have_attribute('aria-expanded','true')
     expect(page.locator('#criteria')).to_contain_text('检查评估协议')
     page.locator('#criteria .criterion button').first.click()
     page.locator('#criteriaReview summary').click();expect(page.locator('#criteriaReviewText')).to_be_visible()
     page.locator('#criteriaReview summary').click()
     # Compact sidebar batch controls still work.
     page.locator('#batchToggle').click()
     for name in ['模型选择与角色切换','科研数据整理']:page.get_by_role('checkbox',name='选择 '+name,exact=True).check()
     expect(page.locator('#batchCount')).to_have_text('2 项');page.locator('#batchTrash').click();page.locator('#batchSubmit').click()
     expect(page.locator('#binCount')).to_have_text('2',timeout=10000)
     page.locator('#openBin').click();page.locator('#binAll').check();page.locator('#binRestore').click()
     expect(page.locator('#binCount')).to_have_text('0',timeout=10000)
     if page.locator('#recycle').is_visible():page.locator('#recycle [data-close]').click()
     if page.locator('#batchToggle').get_attribute('aria-pressed')=='true':page.locator('#batchToggle').click()
     # Lab empty state and correct storage icon.
     page.locator('#labBtn').click();page.locator('#lab').wait_for(state='visible');page.locator('#labNav [data-view=resume]').click()
     expect(page.locator('#labBody .labEmpty')).to_be_visible();page.wait_for_timeout(250);page.locator('#lab').screenshot(path=str(base/'QA-Classic-Resume-Empty.png'))
     page.locator('#labNav [data-view=compare]').click();expect(page.locator('#labBody .labEmpty')).to_be_visible();assert page.locator('#labBody .labCard').count()==1;page.wait_for_timeout(250);page.locator('#lab').screenshot(path=str(base/'QA-Classic-Compare.png'));page.get_by_role('button',name='查看实验复现',exact=True).click();expect(page.locator('#labNav [data-view=experiment]')).to_have_attribute('aria-pressed','true')
     page.locator('#lab [data-close]').click();page.locator('#storageBtn').click();expect(page.locator('#labTitle')).to_have_text('存储管理')
     expect(page.locator('#lab [data-lab-icon=storage]')).to_be_visible();expect(page.locator('#lab [data-lab-icon=research]')).not_to_be_visible()
     expect(page.locator('#lab [data-close]')).to_have_attribute('aria-label','关闭存储管理');page.locator('#lab [data-close]').click()
     # 390px mobile and unauthorized empty state.
     mob=b.new_page(viewport={'width':390,'height':844},device_scale_factor=1,is_mobile=True,has_touch=True);mob.on('pageerror',lambda e:errors.append(str(e)))
     mob.goto(url,wait_until='networkidle');mob.locator('#title').wait_for(state='visible')
     print('mobile horizontal overflow',mob.evaluate('document.documentElement.scrollWidth-innerWidth'),flush=True)
     assert mob.evaluate('document.documentElement.scrollWidth-innerWidth')==0
     mob.screenshot(path=str(base/'QA-Classic-Mobile.png'))
     mob.locator('#menu').click();expect(mob.locator('#sidebar')).to_be_visible();mob.locator('#shade').click(position={'x':380,'y':400})
     mob.locator('#modelBtn').click();mob.locator('#modelDialog').wait_for(state='visible');mob.locator('#antigravityEffort-trigger').click()
     expect(mob.locator('#antigravityEffort-trigger')).to_have_attribute('aria-expanded','true')
     print('mobile model modal overflow',mob.locator('#modelDialog').evaluate('(e)=>e.scrollWidth-e.clientWidth'),flush=True)
     assert mob.locator('#modelDialog').evaluate('(e)=>e.scrollWidth-e.clientWidth')<=2
     un=b.new_page(viewport={'width':1280,'height':800});un.goto(cfg['origin'],wait_until='domcontentloaded');expect(un.locator('#empty')).to_be_visible();expect(un.locator('#heading')).not_to_be_visible()
     un.locator('#empty').screenshot(path=str(base/'QA-Classic-Empty.png'))
     print('Browser errors:',errors,flush=True);assert not errors
     print('PASS: top bars, theme no transition, custom selects/keyboard and persisted role, recipient, timeline, batch, research/storage, mobile, empty state',flush=True);b.close()


def main():
    with tempfile.TemporaryDirectory(prefix="agentbridge-ui-") as tmp:
        base = Path(tmp)
        proc = subprocess.Popen(
            ["node", str(ROOT / "scripts" / "ui-fixture.mjs"), str(base)],
            cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
        )
        try:
            deadline = time.monotonic() + 20
            while not (base / "preview.json").is_file():
                if proc.poll() is not None:
                    raise RuntimeError("Fixture failed: " + proc.stderr.read().decode(errors="replace"))
                if time.monotonic() >= deadline:
                    raise TimeoutError("Fixture did not start")
                time.sleep(0.1)
            run(base)
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
            if proc.stderr:
                proc.stderr.close()

if __name__ == "__main__":
    main()

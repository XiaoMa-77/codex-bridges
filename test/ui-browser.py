"""Real browser UI regression with a synthetic, isolated bridge server.
Run: python test/ui-browser.py (Playwright Chromium, or AGENTBRIDGE_BROWSER_CHANNEL=msedge).
No live models, user records, accounts, or installed service are accessed.
"""
from pathlib import Path
import json, os, re, subprocess, tempfile, time
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]

def check_composer(page):
    box, send = page.locator('#myMessage'), page.locator('#say')
    status, hold = page.locator('#discussionStatus'), page.locator('#hold')
    requests = []

    def record(request):
        if request.url.endswith('/discussion') and request.post_data_json.get('action') in ('message', 'confirm'):
            requests.append(request.post_data_json['action'])

    page.on('request', record)
    for text in ('@Codex ', '＠Antigravity：', '@全部', '@互审 ', '> 引用\n@Codex ', '@unknown hello'):
        box.fill(text)
        expect(send).to_be_disabled(timeout=1000)
        box.press('Enter')
    approval = page.locator('#approve')
    box.fill('')
    expect(approval).to_be_visible()
    expect(approval).to_be_enabled()
    # Enabled state can precede the completion of its 200 ms color transition.
    expect(approval).to_have_css('background-color', re.compile(r'rgb\((8, 124, 99|7, 105, 82)\)'), timeout=3000)
    active_color = approval.evaluate('(el)=>getComputedStyle(el).backgroundColor')
    box.fill('@Codex 修改文件')
    expect(approval).to_be_disabled()
    page.wait_for_function('color=>getComputedStyle(document.getElementById("approve")).backgroundColor!==color',arg=active_color,timeout=1500)
    expect(send).to_be_enabled()
    box.fill('')
    pick = page.locator('#pick')
    pick.set_input_files({'name':'empty.txt', 'mimeType':'text/plain', 'buffer':b''})
    expect(page.locator('#toast')).to_contain_text('空文件')
    pick.set_input_files({'name':'unknown.invalid', 'mimeType':'text/plain', 'buffer':b'unsupported'})
    expect(page.locator('#toast')).to_contain_text('格式不支持')
    expect(page.locator('#picked')).not_to_be_visible()
    expect(send).to_be_disabled()
    pick.set_input_files({'name':'test.txt', 'mimeType':'text/plain', 'buffer':b'valid'})
    expect(send).to_be_enabled()
    box.fill('@Antigravity ')
    expect(send).to_be_enabled()
    page.locator('#picked button').click()
    expect(send).to_be_disabled()
    box.fill('保留这条草稿')
    hold.click()
    expect(hold).to_have_attribute('aria-pressed', 'true')
    expect(send).to_be_disabled()
    expect(status).to_contain_text('已暂停')
    box.press('Enter')
    expect(box).to_have_value('保留这条草稿')
    box.fill('继续')
    expect(send).to_be_enabled()
    box.press('Enter')
    expect(hold).to_have_attribute('aria-pressed', 'false')
    expect(box).to_have_value('')
    assert requests == ['message'], requests
    page.remove_listener('request', record)

def check_team(page):
    loc = page.locator
    page.set_viewport_size({'width': 1440, 'height': 900})
    loc('[data-mode=team]').click()
    expect(loc('#teamBegin')).to_be_visible()
    expect(loc('.session')).to_have_count(0)
    loc('#teamBegin').click()
    loc('#teamBrowse').click()
    loc('.folderRow').first.click()
    # The directory fetch is asynchronous. Wait for the canonical project root before searching.
    expect(loc('#folderPick')).to_be_enabled(timeout=10000)
    expect(loc('.folderRow').filter(has_text='Navigation-Research')).to_have_count(1)
    loc('#folderSearch').fill('Navigation')
    loc('.folderRow').filter(has_text='Navigation-Research').click()
    loc('#folderPick').click()
    expect(loc('#teamProject')).to_have_value(re.compile('Navigation-Research$'))
    expect(loc('#teamPermission')).to_have_value('read-only')
    expect(loc('#modelStart')).to_be_disabled()
    loc('#swapRole').click()
    expect(loc('#modelWorker')).to_have_value('antigravity')
    for agent in ('codex', 'antigravity'):
        picker = loc('#'+agent+'Model-trigger')
        picker.click()
        picker.press('ArrowDown')
        picker.press('ArrowDown')
        picker.press('Enter')
    loc('#teamExtra summary').click()
    loc('#teamCriteria').fill('核查采样规则和指标的单位。')
    loc('#teamLimit').select_option('0')
    loc('#teamPermission').select_option('full-access')
    page.once('dialog',lambda dlg:dlg.dismiss())
    loc('#modelStart').click()
    expect(loc('#modelDialog')).to_be_visible()
    expect(loc('#modelStatus')).to_contain_text('已取消完整访问')
    page.once('dialog',lambda dlg:dlg.accept())
    loc('#modelStart').click()
    expect(loc('#teamStart')).to_be_visible()
    expect(loc('#teamIntroText')).to_contain_text('完整访问')
    expect(loc('#myMessage')).to_be_editable()
    # Replay a real Team phase sequence without calling either CLI.
    trace=page.evaluate("""()=>{
      const base=data.rounds.at(-1), now=Date.now();
      const plan={planning:1,stage:'failed',created:now-50000,finished:now-40000};
      const waiting={...base,teamKind:'team',worker:'codex',created:plan.created,gate:'retry',phase:'queued',
        status:'running',review:'working',finished:null,consults:[plan]};
      const times=at=>{drawTimings(waiting,at);return [stepCount.innerText,...metrics.map(m=>m.innerText)]};
      const frozen=JSON.stringify(times(now))===JSON.stringify(times(now+90000));
      const recipients=['codex','antigravity'].map(worker=>Team.receiver({...waiting,worker}));
      const resumed={...waiting,gate:null,messages:[{kind:'user',at:now-5000}],launching:now-4000,finished:now,
        status:'completed',review:'awaiting_user'};
      drawTimings(resumed,now);
      const active=metrics[0].textContent;
      const extra={planning:4,created:now-2000,stage:'working',progress:{started:now-1500,stages:[],replies:[]}};
      showDetails({...resumed,consults:[plan,extra]});
      const step=document.querySelector('.step.current')?.textContent;
      const label=$('stepLabel').textContent;
      showDetails(resumed);
      const restored=$('steps').textContent;
      draw();
      return {frozen,recipients,active,step,label,restored};
    }""")
    assert trace['frozen'] and trace['active']=='15.00 秒',trace
    assert trace['recipients']==['antigravity','codex'],trace
    assert '并行分析' in trace['step'] and trace['label']=='1 / 3 步',trace
    assert '人工验收' in trace['restored'],trace
    expect(loc('#approve')).to_be_hidden()
    for width, height in [(1920, 1080), (1366, 768), (1280, 720), (390, 844)]:
        page.set_viewport_size({'width': width, 'height': height})
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        assert loc('#teamStart').evaluate('(e)=>e.scrollWidth<=e.clientWidth')
        if width >= 1280:
            assert loc('#teamStart').evaluate('(e)=>e.scrollHeight<=e.clientHeight+2'),width
    page.set_viewport_size({'width': 1440, 'height': 900})
    loc('#events').click()
    expect(loc('#teamStart')).to_be_hidden()
    loc('#chat').click()
    loc('[data-route=cross]').click()
    expect(loc('#myMessage')).to_have_value('@互审 ')
    expect(loc('#say')).to_be_disabled()
    loc('#myMessage').fill('@互审 核对样例数据')
    loc('#say').click()
    expect(loc('#teamStart')).to_be_hidden()
    expect(loc('#feed')).to_contain_text('交叉评审结束')
    expect(loc('#feed .body').filter(has_text='只读核对样例数据')).to_have_count(5)
    expect(loc('#stepLabel')).to_have_text('4 / 4 步')
    expect(loc('#feed')).to_contain_text('汇总共识与分歧')
    expect(loc('#timings .metric.launch b')).to_have_text('5')
    expect(loc('#timings .metric.run b')).not_to_have_text('—')
    loc('#events').click()
    expect(loc('#feed .event.ok')).to_contain_text('交叉评审')
    loc('#chat').click()
    expect(loc('#approve')).to_be_hidden()
    loc('#roomBtn').click()
    expect(loc('#teamAccess')).to_have_value('full-access')
    loc('#teamAccess').select_option('read-only')
    loc('#controls [data-close]').first.click()
    expect(loc('#feed')).to_contain_text('下一轮执行权限已改为只读')
    loc('#myMessage').fill('这是一条草稿')
    loc('[data-mode=bridge]').click()
    expect(loc('#title')).to_be_visible()
    expect(loc('#myMessage')).not_to_have_value('这是一条草稿')
    loc('[data-mode=team]').click()
    expect(loc('#myMessage')).to_have_value('这是一条草稿')
    page.reload(wait_until='domcontentloaded')
    expect(loc('#myMessage')).to_have_value('这是一条草稿')
    expect(loc('#teamStop')).to_be_hidden()
    loc('[data-mode=bridge]').click()
    loc('.sessionMore').first.click()
    loc('#teamHandoff').click()
    expect(loc('#teamSource')).to_be_visible()
    expect(loc('#teamProject')).not_to_be_editable()
    loc('#modelLater').click()
    print('PASS: Team creation, roles, project picker, model selection, responsive composer, cross-review, mode switch, handoff and draft recovery', flush=True)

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
     assert page.locator('#inspector > #timings').count()==1
     assert page.locator('#inspector > section').evaluate_all('(els)=>els.map(e=>e.id)')==['state','criteria','metadata','timings']
     expect(page.locator('#events')).to_be_visible()
     # Verify contrast switches in one layout pass and saved theme is applied before regular view code.
     result=page.evaluate("""()=>{document.getElementById('theme').click();return {theme:document.documentElement.dataset.theme,stop:document.documentElement.classList.contains('theme-switching'),duration:getComputedStyle(document.querySelector('#feed')).transitionDuration}}""")
     print('theme',result,flush=True);assert result['theme']=='porcelain' and result['stop'] and result['duration']=='0s'
     page.wait_for_timeout(2300)
     for wd,ht in [(2560,1370),(2048,1112),(1920,1080),(1706,900),(1440,900),(1280,800),(1366,768),(1280,720),(1100,800)]:
      page.set_viewport_size({'width':wd,'height':ht});page.wait_for_timeout(350)
      boxes={k:page.locator(k).bounding_box()['height'] for k in ['header','#heading','#presence','article>.bar','#feed']}
      print(wd,ht,boxes,flush=True)
      assert page.evaluate('document.documentElement.scrollWidth-innerWidth')==0
      assert page.locator('#path').is_visible()
      assert page.locator('#heading').bounding_box()['y']>=page.locator('header').bounding_box()['height']-1
      assert boxes['header']+boxes['#heading']<=195, boxes
      heading=page.locator('#heading').bounding_box()
      members=page.locator('#members').bounding_box()
      detail=page.locator('#inspector').bounding_box()
      assert 0<=detail['x']-(members['x']+members['width'])<=24, (heading,members,detail)
      assert not page.locator('#metadata .roundMore').evaluate('(e)=>e.open')
      assert page.locator('#criteria .criterion').count()==7
      assert 'publication-grade figure' in page.locator('#criteria .criterion b').nth(4).inner_text()
      assert page.locator('#native').is_visible()
      assert page.locator('#roundExtra dd').count()==4
      assert page.locator('#members .agentNode').count()==3
      assert page.locator('#timings').bounding_box()['y']>=page.locator('#metadata').bounding_box()['y']
      assert page.locator('#timings .metric b').count()==6
      assert page.locator('#timings #track').is_visible()
      if wd>=1920:
       usable=page.locator('#feed').evaluate("(e)=>e.clientWidth-parseFloat(getComputedStyle(e).paddingLeft)-parseFloat(getComputedStyle(e).paddingRight)")
       print('reading width',usable,flush=True);assert usable>=1100
      assert page.locator('#roundMeta').bounding_box()['height']<=220
      assert page.locator('#metadata dl.roleFacts').count()==2
      for sel in ['#nextSettings dl','#roundMeta']:
       assert page.locator(sel+' dt').count()==2 and page.locator(sel+' dd').count()==4
      metrics=page.locator('#timings .metric:is(.queue,.launch,.first,.run)').evaluate_all("(els)=>els.map(e=>getComputedStyle(e.querySelector('span'),'::before').content)")
      assert len(metrics)==4 and all(x!='none' for x in metrics)
      assert page.locator('#composer').is_visible()
      print('classic layout, model rows compact, 4 timing markers',flush=True)
      panel=page.locator('#inspector').evaluate('(e)=>({height:e.clientHeight,scroll:e.scrollHeight})')
      print('inspector',panel,flush=True)
      # At rest the timing bar and padding fit the rail. Opening a detail may scroll.
      assert panel['height']==panel['scroll'], (wd,ht,panel)
      assert page.locator('#inspector').evaluate("""e=>{
        const rect=e.getBoundingClientRect(), cards=e.querySelectorAll(':scope > section');
        const top=cards[0].getBoundingClientRect().top-rect.top;
        const bottom=rect.bottom-cards[cards.length-1].getBoundingClientRect().bottom;
        return bottom>=7 && Math.abs(top-bottom)<=2;
      }"""),(wd,ht)
      assert page.locator('#inspector').evaluate('e=>e.scrollWidth<=e.clientWidth+1 && getComputedStyle(e).overflowY==="auto"')
      assert page.locator('#steps .step').first.evaluate('e=>parseFloat(getComputedStyle(e).fontSize)>=14')
      for area in ['.projectActions','.composeLine','#sidebar .localTools']:
       assert page.locator(area).evaluate('e=>e.scrollWidth<=e.clientWidth+1'),(wd,area)
      assert page.locator('#timings').bounding_box()['height']>120
      assert page.locator('#criteriaReview').get_attribute('open') is None
     # Verify the controls survive successive UI updates, without sending any real tasks.
     page.set_viewport_size({'width':2560,'height':1370})
     expect(page.locator('#stepCount')).to_have_attribute('aria-expanded','true')
     page.wait_for_timeout(300)
     page.locator('#stepCount').click()
     expect(page.locator('#stepCount')).to_have_attribute('aria-expanded','false')
     page.wait_for_timeout(1300)
     assert page.locator('#steps').evaluate('e=>e.inert && e.clientHeight===0')
     page.locator('#stepCount').click()
     expect(page.locator('#requirements .criterion:visible')).to_have_count(3)
     page.locator('#moreCriteria').click()
     expect(page.locator('#requirements .criterion:visible')).to_have_count(7)
     page.locator('#moreCriteria').click()
     page.locator('.roundSwitch button').last.click()
     expect(page.locator('#nextSettings')).to_be_visible()
     page.locator('#editNext').click()
     expect(page.locator('#modelDialog')).to_be_visible()
     page.locator('#modelLater').click()
     page.locator('.roundSwitch button').first.click()
     expect(page.locator('#roundMeta')).to_be_visible()
     stages=page.evaluate('''()=>{
       const base=data.rounds.at(-1), running={...base,status:'running',phase:'running',review:'working',finished:null,reviewed:null,reviewing:false,gate:null};
       const sample=r=>{
         showDetails(r);
         const spinning=[...document.querySelectorAll('#steps .step')].findIndex(node=>getComputedStyle(node.children[0],'::after').animationName==='stageSpin');
         return [spinning,document.querySelectorAll('.step.current').length,document.getElementById('stepLabel').textContent];
       };
       const seq=[sample({...running,started:null,phase:'starting'}),sample(running),sample({...running,gate:'approve',started:null}),
         sample({...base,review:'pending',reviewing:true}),sample({...base,review:'accept',reviewed:Date.now()}),
         sample({...running,status:'failed',finished:Date.now()})];
       if(!document.querySelector('.step.failed'))throw Error('missing failure');
       seq.push(sample(base));return seq;
     }''')
     assert [s[0] for s in stages]==[1,2,-1,3,-1,-1,-1],stages
     assert [s[1] for s in stages]==[1,1,0,1,0,0,0],stages
     assert stages[4][2]=='4 / 4 步',stages
     # Round details start closed and must stay open across polling once requested.
     round_more=page.locator('#metadata .roundMore')
     round_more.locator('summary').click()
     page.wait_for_timeout(2300)
     assert round_more.evaluate('(e)=>e.open')
     round_more.locator('summary').click()
     assert not round_more.evaluate('(e)=>e.open')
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
     expect(page.locator('#modelWorker-trigger')).to_be_visible();assert page.locator('#modelDialog [data-close] svg').evaluate('(e)=>e.getBoundingClientRect().width')==14
     page.locator('#codexModel-trigger').click()
     expect(page.locator('#codexModel-trigger')).to_have_attribute('aria-expanded','true')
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
     # A missing CLI must not be offered as an executor. Restore controls on reopen.
     def one_way(route):
      body=route.request.post_data_json
      if body.get('action')=='models' and body.get('agent')=='antigravity':
       route.fulfill(json={'options':[], 'unavailable':True})
      else:
       route.continue_()
     page.route('**/discussion',one_way)
     page.locator('#modelBtn').click()
     expect(page.locator('#modelStart')).to_be_enabled()
     expect(page.locator('#swapRole')).to_be_disabled(timeout=1500)
     expect(page.locator('#modelWorker-trigger')).to_be_disabled()
     page.locator('#modelLater').click()
     page.unroute('**/discussion',one_way)
     page.locator('#modelBtn').click()
     expect(page.locator('#swapRole')).to_be_enabled()
     expect(page.locator('#modelWorker-trigger')).to_be_enabled()
     page.locator('#modelLater').click()
     # Recipient custom menu still edits addressing.
     page.locator('#recipient-trigger').click();page.locator('#recipient-trigger').press('ArrowDown');page.locator('#recipient-trigger').press('Enter')
     assert page.locator('#myMessage').input_value().startswith('@')
     page.locator('#myMessage').fill('')
     check_composer(page)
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
     if not page.locator('#criteria .criterion button').first.is_visible():page.locator('#moreCriteria').click()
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
     expect(page.locator('#labBody .labEmpty')).to_be_visible();page.wait_for_timeout(250)
     page.locator('#labNav [data-view=compare]').click();expect(page.locator('#labBody .labEmpty')).to_be_visible();assert page.locator('#labBody .labCard').count()==1;page.wait_for_timeout(250);page.get_by_role('button',name='查看实验复现',exact=True).click();expect(page.locator('#labNav [data-view=experiment]')).to_have_attribute('aria-pressed','true')
     page.locator('#lab [data-close]').click();page.locator('#storageBtn').click();expect(page.locator('#labTitle')).to_have_text('存储管理')
     expect(page.locator('#lab [data-lab-icon=storage]')).to_be_visible();expect(page.locator('#lab [data-lab-icon=research]')).not_to_be_visible()
     expect(page.locator('#lab [data-close]')).to_have_attribute('aria-label','关闭存储管理');page.locator('#lab [data-close]').click()
     # 390px mobile and unauthorized empty state.
     mob=b.new_page(viewport={'width':390,'height':844},device_scale_factor=1,is_mobile=True,has_touch=True);mob.on('pageerror',lambda e:errors.append(str(e)))
     mob.goto(url,wait_until='networkidle');mob.locator('#title').wait_for(state='visible')
     print('mobile horizontal overflow',mob.evaluate('document.documentElement.scrollWidth-innerWidth'),flush=True)
     assert mob.evaluate('document.documentElement.scrollWidth-innerWidth')==0
     mob.locator('#menu').click();expect(mob.locator('#sidebar')).to_be_visible();mob.locator('#shade').click(position={'x':380,'y':400})
     mob.locator('#modelBtn').click();mob.locator('#modelDialog').wait_for(state='visible');mob.locator('#antigravityEffort-trigger').click()
     expect(mob.locator('#antigravityEffort-trigger')).to_have_attribute('aria-expanded','true')
     print('mobile model modal overflow',mob.locator('#modelDialog').evaluate('(e)=>e.scrollWidth-e.clientWidth'),flush=True)
     assert mob.locator('#modelDialog').evaluate('(e)=>e.scrollWidth-e.clientWidth')<=2
     un=b.new_page(viewport={'width':1280,'height':800});un.goto(cfg['origin'],wait_until='domcontentloaded');expect(un.locator('#empty')).to_be_visible();expect(un.locator('#heading')).not_to_be_visible()
     check_team(page)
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

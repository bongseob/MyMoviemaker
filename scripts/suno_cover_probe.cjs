const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { __test: suno } = require('../electron/services/suno.cjs');

const article = { title: '새 기사 제목', summary: '새 기사 첫째 줄입니다.\n둘째 줄도 유지합니다.' };
const event = { sender: { send() {} } };

// Reproduce the inspected Suno controls, including the drag-only Remix target
// and the separate library heading and Save-to destination.
function fixture(options = {}) {
    return `
        <button onclick="document.querySelector('#directory').hidden=false">Workspaces</button>
        <div id="directory" hidden>
            <div role="button" onclick="workspace('커버곡')"><span>커버곡</span><span>1 song</span></div>
            <div role="button" onclick="workspace('My Workspace')"><span>My Workspace</span><span>3 songs</span></div>
        </div>
        <div><span>Save to...</span><button aria-haspopup="dialog" id="save">My Workspace</button></div>
        <div class="line-clamp-1" id="heading">My Workspace</div>
        <div id="rows" style="position:absolute;left:700px;top:300px;width:400px"></div>
        <div id="drop" hidden style="position:absolute;left:100px;top:150px;width:200px;height:80px"
             ondragover="event.preventDefault()" ondrop="attach(event)">Drop here to remix</div>
        <div id="audio"></div>
        <textarea aria-label="Lyrics" placeholder="Enter lyrics">가사 입력 전</textarea>
        <textarea aria-label="Styles">다른 곡의 스타일</textarea>
        <input placeholder="Song Title (Optional)">
        <button aria-label="Create song" onclick="create()">Create</button>
        <script>
            var options = ${JSON.stringify(options)};
            window.steps = [];
            window.created = 0;
            function row(id, title, draggable = false) {
                return '<div ' + (draggable ? 'draggable="true" ondragstart="drag(event)"' : '') + '>'
                    + '<div data-testid="clip-row" data-clip-status="complete" role="group" aria-label="' + title + '">'
                    + '<a href="/song/' + id + '">' + title + '</a><button aria-label="More options">More</button></div></div>';
            }
            function workspace(name) {
                window.steps.push('workspace:' + name);
                document.querySelector('#directory').hidden = true;
                document.querySelector('#heading').textContent = name;
                document.querySelector('#save').textContent = options.breakDestination && name === 'My Workspace' ? '커버곡' : name;
                document.querySelector('#rows').innerHTML = name === '커버곡'
                    ? row('similar-id', '뉴스래퍼*커버곡*', true)
                        + (options.missing ? '' : row('source-id', '뉴스래퍼커버곡', true))
                        + (options.duplicate ? row('duplicate-id', '뉴스래퍼커버곡', true) : '')
                    : row('destination-existing', '이미 내 Workspace에 있던 곡');
                if (name === 'My Workspace') {
                    if (options.breakStyle) document.querySelector('[aria-label="Styles"]').value = '다른 스타일';
                    if (options.breakLyrics) document.querySelector('[aria-label="Lyrics"]').value = '원곡의 가사';
                    if (options.breakCover) document.querySelector('#audio').innerHTML = '';
                    if (options.breakTitle) document.querySelector('input').value = '뉴스래퍼커버곡';
                }
            }
            function drag(event) {
                event.dataTransfer.setData('text/plain', event.target.querySelector('a').getAttribute('href'));
                document.querySelector('#drop').hidden = false;
            }
            function attach(event) {
                event.preventDefault();
                const id = event.dataTransfer.getData('text/plain').split('/').pop();
                window.steps.push('cover:' + id);
                document.querySelector('#drop').hidden = true;
                document.querySelector('#audio').innerHTML = '<button aria-label="Change condition type from Cover">Cover</button>'
                    + '<img width="40" height="40" alt="Cover art for 뉴스래퍼커버곡" src="https://cover.test/' + id + '.png">'
                    + '<button aria-label="Clear audio condition">Clear</button>';
                document.querySelector('[aria-label="Clear audio condition"]').onclick = () => { document.querySelector('#audio').innerHTML = ''; };
                document.querySelector('#audio img').alt = 'Cover art for 뉴스래퍼커버곡';
                document.querySelector('[aria-label="Styles"]').value = '원곡 스타일을 그대로 유지';
                document.querySelector('[aria-label="Lyrics"]').value = '원곡의 가사';
                document.querySelector('input').value = '뉴스래퍼커버곡';
            }
            document.querySelector('[aria-label="Lyrics"]').addEventListener('input', () => window.steps.push('lyrics'));
            function create() {
                window.created++;
                window.steps.push('create');
                document.querySelector('#rows').insertAdjacentHTML('afterbegin', row('new-cover', '새 기사 제목'));
            }
            document.querySelector('#rows').innerHTML = row('destination-existing', '이미 내 Workspace에 있던 곡');
        </script>
    `;
}

(async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ viewport: { width: 1366, height: 1000 } });
        page.on('pageerror', error => { throw error; });
        await page.route('https://cover.test/**', route => route.fulfill({ status: 204 }));
        await page.setContent(fixture());
        const source = await suno.prepareSunoCover(page, event, article, 1500);
        assert.equal(source.id, 'source-id');
        assert.equal(source.style, '원곡 스타일을 그대로 유지');
        const existing = await suno.snapshotSunoTrackIds(page);
        assert.deepEqual([...existing], ['destination-existing']);
        await suno.clickSunoCreateButton(page, () => suno.assertSunoCoverReady(page, source, article.summary, article.title, 300));
        const steps = await page.evaluate(() => window.steps);
        assert.equal(steps[0], 'workspace:커버곡');
        assert.equal(steps[1], 'cover:source-id');
        assert.ok(steps.indexOf('lyrics') > steps.indexOf('cover:source-id'));
        assert.ok(steps.indexOf('workspace:My Workspace') > steps.indexOf('lyrics'));
        assert.equal(steps.at(-1), 'create');
        assert.equal((await suno.findNewSunoTrack(page, existing)).id, 'new-cover');
        console.log('PASS: exact source, drag, lyrics, original style, destination, new track');

        for (const [option, message] of [
            ['missing', /하나로 특정/],
            ['duplicate', /하나로 특정/],
            ['breakDestination', /저장 위치 확인 실패/],
            ['breakStyle', /원곡 스타일/],
            ['breakLyrics', /가사가 요청한 요약문과 다릅니다/],
            ['breakTitle', /새 곡 제목/],
            ['breakCover', /Timeout/]
        ]) {
            await page.setContent(fixture({ [option]: true }));
            await assert.rejects(suno.prepareSunoCover(page, event, article, 500), message);
            assert.equal(await page.evaluate(() => window.created), 0);
            console.log('PASS: stops before creation on ' + option);
        }

        await page.setContent(fixture());
        const prepared = await suno.prepareSunoCover(page, event, article, 1500);
        await page.locator('#save').evaluate(e => { e.textContent = '커버곡'; });
        await assert.rejects(suno.clickSunoCreateButton(page, () => suno.assertSunoCoverReady(
            page, prepared, article.summary, article.title, 300
        )));
        assert.equal(await page.evaluate(() => window.created), 0);
        console.log('PASS: rechecks destination immediately before clicking Create');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });

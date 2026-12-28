const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { __test: suno } = require('../electron/services/suno.cjs');

const article = { title: '새 기사 제목', summary: '새 기사 첫째 줄입니다.\n둘째 줄도 유지합니다.' };
const event = { sender: { send() {} } };

// Reproduce the Suno collection filter and the drag-only Remix target.
function fixture(options = {}) {
    return `
        <button onclick="window.steps.push('my-songs'); document.querySelector('#directory').hidden=false">내 곡</button>
        <div id="directory" hidden>
            <button onclick="filterSongs(true)"><span>커버곡</span></button>
        </div>
        <div hidden><button><span>커버곡</span></button></div>
        <button id="all-songs" onclick="filterSongs(false)" hidden>모든 곡 보기</button>
        <div id="rows" style="position:absolute;left:700px;top:300px;width:400px"></div>
        <div id="drop" hidden style="position:absolute;left:100px;top:150px;width:200px;height:80px"
             ondragover="event.preventDefault()" ondrop="attach(event)">Drop here to remix</div>
        <div id="audio"></div>
        <textarea aria-label="Lyrics" placeholder="Enter lyrics">가사 입력 전</textarea>
        <textarea placeholder=""></textarea>
        <textarea aria-label="Styles">다른 곡의 스타일</textarea>
        <input placeholder="Song Title (Optional)">
        <button aria-label="Create song" onclick="create()">만들기</button>
        <script>
            var options = ${JSON.stringify(options)};
            window.steps = [];
            window.created = 0;
            function row(id, title, draggable = false) {
                return '<div ' + (draggable ? 'draggable="true" ondragstart="drag(event)"' : '') + '>'
                    + '<div data-testid="clip-row" data-clip-status="complete" role="group" aria-label="' + title + '">'
                    + '<a href="/song/' + id + '">' + title + '</a><button aria-label="More options">More</button></div></div>';
            }
            function filterSongs(coverOnly) {
                window.steps.push(coverOnly ? 'collection:커버곡' : 'all-songs');
                document.querySelector('#all-songs').hidden = !coverOnly && !options.breakView;
                document.querySelector('#rows').innerHTML = coverOnly
                    ? row('similar-id', '뉴스래퍼*커버곡*', true)
                        + (options.missing ? '' : row('source-id', '뉴스래퍼커버곡', true))
                        + (options.duplicate ? row('duplicate-id', '뉴스래퍼커버곡', true) : '')
                    : row('destination-existing', '이미 내 Workspace에 있던 곡');
                if (!coverOnly) {
                    if (options.breakStyle) document.querySelector('[aria-label="Styles"]').value = '다른 스타일';
                    if (options.breakCover) document.querySelector('#audio').innerHTML = '';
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
            document.querySelector('input').addEventListener('blur', () => {
                if (options.breakTitle) document.querySelector('input').value = '뉴스래퍼커버곡';
                if (options.breakLyrics) document.querySelector('[aria-label="Lyrics"]').value = '원곡의 가사';
            });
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
    const visible = process.argv.includes('--visible');
    const browser = await chromium.launch({ headless: !visible, slowMo: visible ? 500 : 0 });
    try {
        const page = await browser.newPage({ viewport: { width: 1366, height: 1000 } });
        page.on('pageerror', error => { throw error; });
        await page.route('https://cover.test/**', route => route.fulfill({ status: 204 }));
        await page.setContent(fixture().replace('<button onclick="window.steps.push(\'my-songs\'); document.querySelector(\'#directory\').hidden=false">내 곡</button>', '').replace('id="directory" hidden', 'id="directory"'));
        await suno.selectSunoCoverCollection(page, 500);
        assert.equal(await page.locator('#all-songs').isVisible(), true);
        assert.deepEqual(await page.evaluate(() => window.steps), ['collection:커버곡']);
        console.log('PASS: visible cover collection without My Songs control');

        await page.setContent(fixture());
        if (visible) {
            await page.bringToFront();
            await page.waitForTimeout(5000);
        }
        const source = await suno.prepareSunoCover(page, event, article, 1500);
        assert.equal(source.id, 'source-id');
        assert.equal(source.style, '원곡 스타일을 그대로 유지');
        const existing = await suno.snapshotSunoTrackIds(page);
        assert.deepEqual([...existing], ['destination-existing']);
        await suno.clickSunoCreateButton(page, () => suno.assertSunoCoverReady(page, source, article.summary, article.title, 300));
        const steps = await page.evaluate(() => window.steps);
        assert.deepEqual(steps.slice(0, 4), ['my-songs', 'collection:커버곡', 'cover:source-id', 'all-songs']);
        assert.ok(steps.indexOf('lyrics') > steps.indexOf('all-songs'));
        assert.equal(steps.at(-1), 'create');
        assert.equal((await suno.findNewSunoTrack(page, existing)).id, 'new-cover');
        console.log('PASS: My Songs, collection, exact source, drag, all songs, original style, Create');

        if (visible) {
            await page.getByRole('link', { name: article.title, exact: true }).highlight();
            await page.waitForTimeout(60000);
            return;
        }

        for (const [option, message] of [
            ['missing', /하나로 특정/],
            ['duplicate', /하나로 특정/],
            ['breakView', /Timeout/],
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
        await page.locator('#all-songs').evaluate(e => { e.hidden = false; });
        await assert.rejects(suno.clickSunoCreateButton(page, () => suno.assertSunoCoverReady(
            page, prepared, article.summary, article.title, 300
        )));
        assert.equal(await page.evaluate(() => window.created), 0);
        console.log('PASS: rechecks all-songs view immediately before clicking Create');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });

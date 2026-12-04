const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');

// نام فایل لیست لینک‌ها به dibara.txt تغییر کرد
const LIST_FILE = path.join(__dirname, 'dibara.txt'); 

const CONCURRENCY = 8;
const NAV_TIMEOUT = 60000;
const POST_LOAD_WAIT = 900;
const BETWEEN_URL_WAIT = 150;
const SCROLL_PX = 500;

const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.5 Mobile/15E148 Safari/604.1';
const VIEWPORT = { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true };

const BLOCKED_RESOURCE_TYPES = new Set(['media', 'font']);
const BLOCKED_URL_PATTERNS = [
    'googletagmanager', 'google-analytics', '/gtag/js', 'doubleclick',
    'clarity.ms', 'hotjar', 'connect.facebook.net', 'facebook.com/tr'
];

function getCacheStatus(headers) {
    const litespeed = headers['x-litespeed-cache'];
    if (litespeed) return litespeed.trim().toUpperCase();
    const cf = headers['cf-cache-status'];
    if (cf) return cf.trim().toUpperCase();
    const xcache = headers['x-cache'];
    if (xcache) return xcache.trim().toUpperCase();
    return 'UNKNOWN';
}

async function configurePage(page) {
    await page.setUserAgent(MOBILE_UA);
    await page.setViewport(VIEWPORT);
    await page.setRequestInterception(true);

    page.on('request', req => {
        const url = req.url().toLowerCase();
        const resourceType = req.resourceType();

        if (BLOCKED_RESOURCE_TYPES.has(resourceType)) {
            req.abort();
            return;
        }

        for (const pattern of BLOCKED_URL_PATTERNS) {
            if (url.includes(pattern)) {
                req.abort();
                return;
            }
        }
        req.continue();
    });
}

async function processUrl(workerId, url, browser) {
    const page = await browser.newPage();
    try {
        await configurePage(page);
        
        let response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT });
        await page.evaluate((px) => window.scrollBy(0, px), SCROLL_PX);
        await new Promise(r => setTimeout(r, POST_LOAD_WAIT));

        let headers = response ? response.headers() : {};
        let status = getCacheStatus(headers);

        if (status.includes('MISS')) {
            await new Promise(r => setTimeout(r, 250));
            response = await page.reload({ waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT });
            headers = response ? response.headers() : {};
            status = getCacheStatus(headers);
            console.log(`[W${workerId}] 🔁 reload (${status}): ${url}`);
        } else {
            console.log(`[W${workerId}] ✅ (${status}): ${url}`);
        }
    } catch (err) {
        console.error(`[W${workerId}] ❌ Error for ${url}: ${err.message}`);
    } finally {
        await page.close();
    }
}

async function main() {
    if (!fs.existsSync(LIST_FILE)) {
        console.log(`List file not found at: ${LIST_FILE}`);
        return;
    }

    const content = fs.readFileSync(LIST_FILE, 'utf8');
    const urls = content.split(/\r?\n/)
        .map(l => l.trim())
        .filter(l => l.length > 0 && l.startsWith('http'));

    if (urls.length === 0) {
        console.log('No valid URLs found in dibara.txt.');
        return;
    }

    console.log(`Loaded ${urls.length} URLs from dibara.txt. Starting browser...`);

    let chromePath = process.env.CHROME_PATH || '/usr/bin/google-chrome';

    const browser = await puppeteer.launch({
        executablePath: chromePath,
        headless: "new",
        args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-dev-shm-usage',
            '--disable-gpu',
            '--mute-audio',
            '--blink-settings=imagesEnabled=false',
            '--no-first-run',
            '--disable-extensions'
        ]
    });

    const queue = [...urls];
    const workers = [];

    for (let i = 0; i < Math.min(CONCURRENCY, queue.length); i++) {
        const workerId = i + 1;
        workers.push((async () => {
            while (queue.length > 0) {
                const url = queue.shift();
                if (!url) break;
                await processUrl(workerId, url, browser);
                await new Promise(r => setTimeout(r, BETWEEN_URL_WAIT));
            }
        })());
    }

    await Promise.all(workers);
    await browser.close();
    console.log('Done.');
}

main();

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("node:child_process");

const PLACEHOLDER = "INSERT_INSTAGRAM_SESSION_ID";
const MAX_BUFFER = 50 * 1024 * 1024;

const POST_ID_PATTERN = /instagram\.com\/(?:p|tv|reel|reels)\/([\w-]+)/;
const REEL_PATTERN = /instagram\.com\/reels?\//;
const POST_PATTERN = /instagram\.com\/(?:p|tv)\//;
const STORY_ID_PATTERN = /\/stories\/[^/?]+\/(\d+)/;
const SHARE_PATTERN = /instagram\.com\/share\//;

const GalleryDlMessage = Object.freeze({
    ERROR: -1,
    URL: 3,
});

function run(cmd, args) {
    return new Promise(resolve => {
        execFile(cmd, args, { maxBuffer: MAX_BUFFER }, (error, stdout, stderr) => {
            const code = error ? (typeof error.code === "number" ? error.code : 1) : 0;
            if (error && !stderr) stderr = error.message;
            resolve({ code, stdout: stdout || "", stderr: stderr || "" });
        });
    });
}

const urlItem = value => ({ type: "url", value });
const fileItem = value => ({ type: "file", value });

function hasValidSession(sessionId) {
    return Boolean(sessionId) && !sessionId.includes(PLACEHOLDER) && sessionId.length > 20;
}

function makeCookiesFile(sessionId) {
    const file = path.join(makeTmpDir("insta_cookies_"), "cookies.txt");
    fs.writeFileSync(file,
        "# Netscape HTTP Cookie File\n" +
        `.instagram.com\tTRUE\t/\tTRUE\t0\tsessionid\t${sessionId}\n`);
    return file;
}

function withCookies(args, cookies) {
    return cookies ? ["--cookies", cookies, ...args] : args;
}

function makeTmpDir(prefix = "insta_") {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function runForFile(cmd, args, out) {
    const dl = await run(cmd, args);
    if (dl.code === 0 && fs.existsSync(out)) return out;
    console.error(dl.stderr || dl.stdout);
    fs.rmSync(path.dirname(out), { recursive: true, force: true });
    return null;
}

function publicImageUrl(postUrl) {
    const m = postUrl.match(POST_ID_PATTERN);
    return m ? `https://www.instagram.com/p/${m[1]}/media/?size=l` : null;
}

function isSeparateDash(format) {
    return String(format.format_id || "").startsWith("dash-");
}

function imageRank(url) {
    const stp = (String(url).match(/[?&]stp=([^&]+)/) || [])[1] || "";
    if (/^c\d/.test(stp)) return 0;
    if (/_[sp]\d+x\d+/.test(stp)) return 1;
    return 2;
}

function bestImageUrl(entry) {
    const urls = [];
    if (entry.thumbnail) urls.push(entry.thumbnail);
    for (const thumb of entry.thumbnails || []) {
        if (thumb && thumb.url) urls.push(thumb.url);
    }
    return urls.sort((a, b) => imageRank(b) - imageRank(a))[0] || null;
}

function mediaUrlFromEntry(entry) {
    const formats = (entry.formats || []).filter(format => format && format.url);
    // video_versions are one mp4 with the audio inside. DASH lists the picture
    // and the sound as two files, and the first video-only one is silent.
    const progressive = formats.find(format => !isSeparateDash(format) && format.vcodec !== "none");
    if (progressive) return progressive.url;

    const muxed = formats.find(format =>
        format.vcodec && format.vcodec !== "none" && format.acodec && format.acodec !== "none"
    );
    if (muxed) return muxed.url;

    const video = formats.find(format => format.vcodec && format.vcodec !== "none");
    if (video) return video.url;

    return bestImageUrl(entry) || (formats[0] ? formats[0].url : null);
}

async function ytdlpPostItems(url, cookies) {
    const result = await run("yt-dlp", withCookies([
        "-J",
        "--ignore-no-formats-error",
        "--no-download",
        url,
    ], cookies));

    if (!result.stdout.trim()) {
        console.error(result.stderr || "yt-dlp returned no post info");
        return [];
    }

    let data;
    try {
        data = JSON.parse(result.stdout);
    } catch (err) {
        if (!(err instanceof SyntaxError)) throw err;
        console.error(result.stderr || result.stdout.slice(0, 500));
        return [];
    }

    const entries = (Array.isArray(data.entries) ? data.entries : [data]).filter(Boolean);
    const items = [];
    for (const entry of entries) {
        const mediaUrl = mediaUrlFromEntry(entry);
        if (!mediaUrl) continue;
        items.push(urlItem(mediaUrl));
    }

    if (items.length === 0 && result.stderr) console.error(result.stderr);
    return items;
}

async function ytdlpDownload(targetUrl, cookies) {
    const out = path.join(makeTmpDir(), "video.mp4");
    return runForFile("yt-dlp", withCookies(["--merge-output-format", "mp4", "-o", out, targetUrl], cookies), out);
}

async function downloadStoryWithMusic(metadata, cookies) {
    const username = metadata.username || "";
    const mediaId = metadata.media_id || "";
    if (!username || !mediaId) return null;

    const storyUrl = `https://www.instagram.com/stories/${username}/${mediaId}/`;
    const tmpDir = makeTmpDir();
    const out = path.join(tmpDir, `${mediaId}.mp4`);
    return runForFile("gallery-dl", withCookies(["-D", tmpDir, "--filename", "{media_id}.mp4", storyUrl], cookies), out);
}

async function collectGalleryEntries(url, data, cookies) {
    const results = [];
    const storyMatch = url.match(STORY_ID_PATTERN);
    const storyId = storyMatch ? storyMatch[1] : null;

    for (const entry of data) {
        if (!Array.isArray(entry) || entry.length === 0) continue;
        if (entry[0] === GalleryDlMessage.ERROR) {
            console.error(JSON.stringify(entry.length > 1 ? entry[1] : entry));
            continue;
        }
        if (entry[0] !== GalleryDlMessage.URL) continue;

        const mediaUrl = entry[1];
        const metadata = entry[2] || {};

        if (storyId && String(metadata.media_id ?? "") !== storyId) continue;

        if (!mediaUrl.startsWith("ytdl:")) {
            results.push(urlItem(mediaUrl));
            continue;
        }

        const isStory = metadata.subcategory === "stories";
        const hasMusic = Boolean(metadata.audio_artist);
        const directUrl = metadata.video_url;

        if (isStory && directUrl && !hasMusic) {
            results.push(urlItem(directUrl));
            continue;
        }

        const file = isStory && hasMusic
            ? await downloadStoryWithMusic(metadata, cookies)
            : await ytdlpDownload(metadata.post_url || mediaUrl.slice(5), cookies);
        if (file) results.push(fileItem(file));
    }
    return results;
}

async function tryDownload(url, cookies) {
    if (REEL_PATTERN.test(url)) {
        const file = await ytdlpDownload(url, cookies);
        return file ? [fileItem(file)] : [];
    }

    if (POST_PATTERN.test(url)) {
        return await ytdlpPostItems(url, cookies);
    }

    const result = await run("gallery-dl", withCookies(["-j", url], cookies));
    let found = [];

    if (result.stdout.trim()) {
        try {
            const data = JSON.parse(result.stdout);
            found = await collectGalleryEntries(url, data, cookies);
        } catch (err) {
            if (!(err instanceof SyntaxError)) throw err;
            console.error(result.stdout.slice(0, 500));
        }
    }

    if (result.code !== 0 && result.stderr) console.error(result.stderr);
    return found;
}

// /share/ links are a redirect to the real /reel/ or /p/ URL. gallery-dl
// decodes them to the wrong media id, so follow the redirect first.
async function resolveShareUrl(url) {
    if (!SHARE_PATTERN.test(url)) return url;
    try {
        const res = await fetch(url, {
            method: "HEAD",
            redirect: "manual",
            headers: { "User-Agent": "Mozilla/5.0" },
        });
        const location = res.headers.get("location");
        if (location) return new URL(location, url).href;
    } catch (err) {
        console.error("Ne mogu da otvorim share link:", err.message);
    }
    return url;
}

async function fetchInstagramMedia(url, sessionId) {
    let cookiesFile = null;
    url = await resolveShareUrl(url);
    try {
        let found = await tryDownload(url, null);

        if (found.length === 0 && hasValidSession(sessionId)) {
            console.error("Bez tokena nije uspelo, pokusavam sa IG sessionid");
            cookiesFile = makeCookiesFile(sessionId);
            found = await tryDownload(url, cookiesFile);
        }

        if (found.length === 0) {
            const fallback = publicImageUrl(url);
            if (fallback) found = [urlItem(fallback)];
        }

        return found;
    } finally {
        if (cookiesFile) fs.rmSync(path.dirname(cookiesFile), { recursive: true, force: true });
    }
}

module.exports = { fetchInstagramMedia };

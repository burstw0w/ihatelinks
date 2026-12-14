const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("node:child_process");
const { isUnderSizeLimit } = require("../utils/fileUtils");
const { caption, cleanup, sendAndCleanup } = require("../utils/sendMedia");

const AUDIO_KEYWORD = /(?:^|\s)(mp3|m4a)(?:\s|$)/i;

function wantsAudio(content, url) {
    const after = content.slice(content.indexOf(url) + url.length);
    return AUDIO_KEYWORD.test(after);
}

function run(cmd, args) {
    return new Promise(resolve => {
        execFile(cmd, args, { maxBuffer: 10 * 1024 * 1024 }, (error, stdout, stderr) => {
            resolve({ failed: Boolean(error), output: `${stdout || ""}${stderr || ""}${error && !stderr ? error.message : ""}` });
        });
    });
}

async function handleYoutubeAudio(msg, url, author, velicina) {
    console.log("Processing YouTube audio:", url);
    const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "ytaudio_"));

    try {
        const { output } = await run("yt-dlp", [
            "--no-playlist",
            "-f", "bestaudio[ext=m4a]/bestaudio",
            "-x", "--audio-format", "m4a",
            "--embed-metadata",
            "--max-filesize", `${velicina}M`,
            "-o", path.join(dir, "%(title)s.%(ext)s"),
            "--", url,
        ]);

        const name = (await fs.promises.readdir(dir)).find(f => f.endsWith(".m4a") && !f.endsWith(".temp.m4a"));
        const file = name ? path.join(dir, name) : null;

        if (!file || !isUnderSizeLimit(file, velicina)) {
            const tooLarge = !file ? output.includes("larger than max-filesize") : true;
            if (!tooLarge) console.error(output);
            await msg.reply({ content: tooLarge ? `Песма је преко ${velicina}MB, не скидам.` : "Нисам успео да скинем звук." });
            return;
        }

        await sendAndCleanup(msg, caption(author, url), [file], []);
    } finally {
        await cleanup([dir]);
    }
}

module.exports = {
    handleYoutubeAudio,
    wantsAudio,
};

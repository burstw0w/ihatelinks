const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("node:child_process");
const { isUnderSizeLimit } = require("../utils/fileUtils");
const { caption, cleanup, sendAndCleanup, sendVideo } = require("../utils/sendMedia");

const VIDEO_EXT = new Set([".mp4", ".webm", ".mov", ".mkv"]);

function run(cmd, args) {
    return new Promise(resolve => {
        execFile(cmd, args, { maxBuffer: 50 * 1024 * 1024 }, (error, stdout, stderr) => {
            const code = error ? (typeof error.code === "number" ? error.code : 1) : 0;
            if (error && !stderr) stderr = error.message;
            resolve({ code, stdout: stdout || "", stderr: stderr || "" });
        });
    });
}

async function handlePinterest(msg, url, author, velicina) {
    console.log("Processing Pinterest URL:", url);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pint_"));

    try {
        const dl = await run("gallery-dl", [
            "--directory", dir,
            "--filename", "{num}.{extension}",
            url,
        ]);

        const files = fs.readdirSync(dir)
            .filter(name => !name.startsWith("."))
            .map(name => path.join(dir, name))
            .sort();

        if (dl.code !== 0 || files.length === 0) {
            console.error(dl.stderr || dl.stdout || "No Pinterest media found");
            await cleanup([dir]);
            return null;
        }

        if (files.length === 1 && VIDEO_EXT.has(path.extname(files[0]).toLowerCase())) {
            return await sendVideo(msg, url, author, velicina, files[0], [dir]);
        }

        const sendable = [];
        let skippedLarge = false;
        for (const file of files.slice(0, 10)) {
            if (isUnderSizeLimit(file, velicina)) {
                sendable.push(file);
            } else {
                skippedLarge = true;
            }
        }

        if (sendable.length === 0) {
            await msg.reply({ content: "Фајл је превелик јебигони" });
            await cleanup([dir]);
            return null;
        }

        return await sendAndCleanup(msg, caption(author, url, { skippedLarge }), sendable, [dir]);
    } catch (error) {
        console.error("Error processing Pinterest:", error);
        await cleanup([dir]);
        return null;
    }
}

module.exports = {
    handlePinterest
};

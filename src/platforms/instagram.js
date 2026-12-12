const os = require("os");
const path = require("path");
const config = require("../config");
const { fetchInstagramMedia } = require("./instagramDl");
const { downloadFile, checkFileType, MediaType } = require("../utils/download");
const { generateRandomString, isUnderSizeLimit } = require("../utils/fileUtils");
const { caption, cleanup, sendAndCleanup, sendVideo } = require("../utils/sendMedia");

const INSTAGRAM_TMP_PREFIX = path.join(os.tmpdir(), "insta_");

async function handleInstagram(msg, url, author, velicina, match) {
    console.log("Processing Instagram URL:", url);
    
    const items = await fetchInstagramMedia(url, config.instagram.sessionId);
    
    if (items.length === 0) {
        console.error("No media found");
        return null;
    }

    if (match[0] === "nema") {
        return await handleSingleMedia(msg, url, author, velicina, items[0]);
    }

    if (!isNaN(match[0])) {
        const index = parseInt(match[0]) - 1;
        if (index < items.length) {
            return await handleSingleMedia(msg, url, author, velicina, items[index]);
        } else {
            await msg.reply({ content: "Нема снимка са тим бројем." });
            return;
        }
    }

    return await handleMultipleMedia(msg, url, author, velicina, items);
}

async function isVideoItem(item) {
    if (item.type === "file") return item.value.endsWith(".mp4");
    return await checkFileType(item.value) === MediaType.VIDEO || item.value.includes("kkinstagram");
}

async function toLocalFile(item) {
    const isVideo = await isVideoItem(item);

    if (item.type === "file") {
        const dir = path.dirname(item.value);
        const cleanupPath = dir.startsWith(INSTAGRAM_TMP_PREFIX) ? dir : item.value;
        return { fname: item.value, isVideo, cleanupPath };
    }

    const fname = "ins" + generateRandomString() + (isVideo ? ".mp4" : ".jpg");
    await downloadFile(item.value, fname);
    return { fname, isVideo, cleanupPath: fname };
}

async function handleSingleMedia(msg, originalUrl, author, velicina, item) {
    const { fname, isVideo, cleanupPath } = await toLocalFile(item);

    if (isVideo) {
        return await sendVideo(msg, originalUrl, author, velicina, fname, [cleanupPath]);
    }

    if (isUnderSizeLimit(fname, velicina)) {
        return await sendAndCleanup(msg, caption(author, originalUrl), [fname], [cleanupPath]);
    }

    await msg.reply({ content: "Фајл је превелик јебигони" });
    cleanup([cleanupPath]);
}

async function handleMultipleMedia(msg, originalUrl, author, velicina, items) {
    const maxItems = 10;
    let skippedLarge = false;
    const fileList = [];
    const toDelete = [];

    for (const item of items.slice(0, maxItems)) {
        const { fname, cleanupPath } = await toLocalFile(item);

        if (isUnderSizeLimit(fname, velicina)) {
            fileList.push(fname);
            toDelete.push(cleanupPath);
        } else {
            cleanup([cleanupPath]);
            skippedLarge = true;
        }
    }

    if (fileList.length === 0) {
        await msg.reply({ content: "Нисам успео извући ништа из овог поста." });
        return;
    }

    await sendAndCleanup(msg, caption(author, originalUrl, { skippedLarge }), fileList, toDelete);
}

module.exports = {
    handleInstagram
};

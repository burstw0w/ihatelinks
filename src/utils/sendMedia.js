const fs = require("fs");
const { isUnderSizeLimit } = require("./fileUtils");
const { handleVideoCompression } = require("./compression");

function caption(author, url, { compressed = false, skippedLarge = false } = {}) {
    if (skippedLarge) {
        return `<@${author}> качи, али неке ствари нису ту јер су превелике <${url}>`;
    }
    return `<@${author}> качи <${url}>${compressed ? " (компресовано)" : ""}`;
}

async function cleanup(paths) {
    for (const p of paths) {
        await fs.promises.rm(p, { recursive: true, force: true })
            .catch(err => console.error(`Error deleting ${p}:`, err));
    }
}

async function sendAndCleanup(msg, content, files, toDelete = files) {
    try {
        await msg.channel.send({ content, files });
        await msg.delete().catch(err => console.log("Error deleting message:", err));
    } catch (err) {
        console.log("Error during Export File:", err);
    } finally {
        cleanup(toDelete);
    }
}

async function sendVideo(msg, url, author, velicina, fname, toDelete = [fname]) {
    if (isUnderSizeLimit(fname, velicina)) {
        return await sendAndCleanup(msg, caption(author, url), [fname], toDelete);
    }

    const compressionMsg = await msg.reply({ content: "Превелик фајл, ајд да пробам да компресујем" });
    const { shouldCompress, compressedFilePath } = await handleVideoCompression(fname, velicina);

    if (!shouldCompress) {
        await compressionMsg.delete().catch(err => console.log("Error deleting compression message:", err));
        await msg.reply({ content: "Фајл је превелик и за компресију јебигони" });
        cleanup(toDelete);
        return;
    }

    const allFiles = [...toDelete, compressedFilePath];

    if (!isUnderSizeLimit(compressedFilePath, velicina)) {
        await compressionMsg.delete().catch(err => console.log("Error deleting compression message:", err));
        await msg.reply({ content: "Фајл је превелик и након компресије јебигони" });
        cleanup(allFiles);
        return;
    }

    await sendAndCleanup(msg, caption(author, url, { compressed: true }), [compressedFilePath], allFiles);
    await compressionMsg.delete().catch(err => console.log("Error deleting compression message:", err));
}

module.exports = {
    caption,
    cleanup,
    sendAndCleanup,
    sendVideo
};

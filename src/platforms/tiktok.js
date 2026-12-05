const axios = require("axios");
const { execFile } = require("node:child_process");
const { mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { promisify } = require("node:util");
const { downloadVideo } = require("../utils/download");
const { checkFileSize } = require("../utils/fileUtils");
const { handleVideoCompression } = require("../utils/compression");

const runFile = promisify(execFile);
const tikwmOrigin = "https://www.tikwm.com";

async function fetchTikWMPost(url) {
    const { data } = await axios.post(tikwmOrigin + "/api/", {}, {
        headers: {
            accept: "application/json",
            "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
        },
        params: { url, count: 12, cursor: 0, web: 1, hd: 1 },
        timeout: 15000,
    });

    if (data.code !== 0 || !data.data) {
        throw new Error(data.msg || "TikWM did not return post data");
    }

    return data.data;
}

function mediaUrl(path) {
    const url = new URL(path, tikwmOrigin);
    if (url.protocol !== "https:") {
        throw new Error("TikWM returned a non-HTTPS media URL");
    }
    return url.href;
}

async function createPhotoVideo(post, directory, outputPath) {
    const photoPath = join(directory, "photo");
    const audioPath = join(directory, "soundtrack");
    await downloadVideo(mediaUrl(post.images[0]), photoPath);

    // For some photo posts, the playback URL contains the soundtrack.
    const audioSources = new Set([post.play, post.music].filter(Boolean));
    let lastError;
    for (const source of audioSources) {
        try {
            await downloadVideo(mediaUrl(source), audioPath);
            await runFile("ffmpeg", [
                "-y", "-v", "error", "-loop", "1", "-i", photoPath,
                "-i", audioPath, "-map", "0:v:0", "-map", "1:a:0",
                "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2",
                "-c:v", "libx264", "-tune", "stillimage", "-pix_fmt", "yuv420p",
                "-c:a", "aac", "-shortest", "-movflags", "+faststart", outputPath,
            ], { timeout: 120000 });
            return;
        } catch (error) {
            lastError = error;
        }
    }

    throw lastError || new Error("TikWM did not return a soundtrack");
}

async function handleTikTok(msg, url, author, velicina) {
    console.log("Processing TikTok URL:", url);

    let directory;
    let compressionMsg;
    try {
        const post = await fetchTikWMPost(url);
        const imageCount = Array.isArray(post.images) ? post.images.length : 0;
        if (imageCount > 1) {
            await msg.reply({ content: "TikTok posts with multiple photos aren't supported yet." });
            return;
        }

        directory = await mkdtemp(join(tmpdir(), "ihatelinks-tiktok-"));
        const fname = join(directory, "tiktok.mp4");

        if (imageCount === 1) {
            await createPhotoVideo(post, directory, fname);
        } else {
            if (!post.play) {
                throw new Error("No video URL found in TikWM response");
            }
            await downloadVideo(mediaUrl(post.play), fname);
        }

        let attachment = fname;
        let content = `<@${author}> качи: <${url}>`;
        if (checkFileSize(fname, velicina) === 0) {
            compressionMsg = await msg.reply({ content: "Превелик фајл, ајд да пробам да компресујем" });
            const { shouldCompress, compressedFilePath } = await handleVideoCompression(fname, velicina);
            if (!shouldCompress || checkFileSize(compressedFilePath, velicina) !== 1) {
                await msg.reply({ content: "Фајл је превелик за слање." });
                return;
            }
            attachment = compressedFilePath;
            content = `<@${author}> качи <${url}> (компресовано)`;
        }

        await msg.channel.send({ content, files: [attachment] });
        await msg.delete();
    } catch (error) {
        console.error("Error processing TikTok:", error.message);
    } finally {
        if (compressionMsg) {
            await compressionMsg.delete().catch(error => console.error("Error deleting compression message:", error));
        }
        if (directory) {
            await rm(directory, { recursive: true, force: true })
                .catch(error => console.error("Error removing temporary TikTok files:", error));
        }
    }
}

module.exports = { handleTikTok };

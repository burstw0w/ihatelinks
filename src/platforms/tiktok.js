const axios = require("axios");
const { mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { downloadFile } = require("../utils/download");
const { createVideoFromPhoto } = require("../utils/compression");
const { sendVideo } = require("../utils/sendMedia");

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
    await downloadFile(mediaUrl(post.images[0]), photoPath);

    // For some photo posts, the playback URL contains the soundtrack.
    const audioSources = new Set([post.play, post.music].filter(Boolean));
    let lastError;
    for (const source of audioSources) {
        try {
            await downloadFile(mediaUrl(source), audioPath);
            await createVideoFromPhoto(photoPath, audioPath, outputPath);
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
            await downloadFile(mediaUrl(post.play), fname);
        }

        await sendVideo(msg, url, author, velicina, fname, [directory]);
    } catch (error) {
        console.error("Error processing TikTok:", error.message);
    } finally {
        if (directory) {
            await rm(directory, { recursive: true, force: true })
                .catch(error => console.error("Error removing temporary TikTok files:", error));
        }
    }
}

module.exports = { handleTikTok };

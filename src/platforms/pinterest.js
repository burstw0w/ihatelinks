const puppeteer = require("puppeteer");
const config = require("../config");
const { downloadFile } = require("../utils/download");
const { generateRandomString } = require("../utils/fileUtils");
const { sendVideo } = require("../utils/sendMedia");

async function getPinterestVideoUrl(pinterestUrl) {
    const browser = await puppeteer.launch({
        args: ["--no-sandbox"],
        executablePath: config.paths.chromium,
    });
    const page = await browser.newPage();
    let videoSrc = null;

    try {
        const url = "https://ptsave.com/info?url=" + pinterestUrl;
        await page.goto(url);

        const errorMessage = await page.$eval("div.text-xl", el => el.textContent.trim());
        if (errorMessage.includes("Sorry, we could not find any video on this Pin.")) {
            console.log("Video not found on Pin.");
            return null;
        }

        await page.waitForSelector("video.h-80");
        videoSrc = await page.$eval("video.h-80", el => el.getAttribute("src"));
    } catch (error) {
        console.error("Error fetching Pinterest video:", error);
    } finally {
        await browser.close();
        return videoSrc;
    }
}

async function handlePinterest(msg, url, author, velicina) {
    console.log("Processing Pinterest URL:", url);

    try {
        const media = await getPinterestVideoUrl(url);

        if (!media || !media.includes("pinimg.com/videos/")) {
            console.log("No valid Pinterest video found");
            return null;
        }

        const fname = "pint" + generateRandomString() + ".mp4";
        await downloadFile(media, fname);
        await sendVideo(msg, url, author, velicina, fname);
    } catch (error) {
        console.error("Error processing Pinterest:", error);
        return null;
    }
}

module.exports = {
    handlePinterest
};

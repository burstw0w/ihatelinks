const puppeteer = require("puppeteer");
const config = require("../config");
const { downloadFile } = require("../utils/download");
const { generateRandomString } = require("../utils/fileUtils");
const { sendVideo } = require("../utils/sendMedia");

async function getRedditVideoUrl(redditUrl) {
    const browser = await puppeteer.launch({
        args: ["--no-sandbox"],
        executablePath: config.paths.chromium,
    });
    const page = await browser.newPage();
    let downloadHref;

    try {
        const url = "https://rapidsave.com/info?url=" + redditUrl;
        await page.goto(url);

        await page.waitForSelector(".downloadbutton");
        downloadHref = await page.$eval(".downloadbutton", (el) =>
            el.getAttribute("href")
        );
    } catch (error) {
        console.error("Error fetching Reddit video:", error);
    } finally {
        await browser.close();
        return downloadHref;
    }
}

async function handleReddit(msg, url, author, velicina) {
    console.log("Processing Reddit URL:", url);

    try {
        const media = await getRedditVideoUrl(url);

        if (!media || !media.includes("sd.rapidsave.com")) {
            console.log("No valid Reddit video found");
            return null;
        }

        const fname = "rd" + generateRandomString() + ".mp4";
        await downloadFile(media, fname);
        await sendVideo(msg, url, author, velicina, fname);
    } catch (error) {
        console.error("Error processing Reddit:", error);
        return null;
    }
}

module.exports = {
    handleReddit
};

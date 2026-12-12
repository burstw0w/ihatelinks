const util = require("util");
const exec = util.promisify(require("child_process").exec);
const { generateRandomString } = require("../utils/fileUtils");
const { sendVideo } = require("../utils/sendMedia");

async function handleYouTube(msg, url, author, velicina) {
    console.log("Processing YouTube Shorts URL:", url);

    try {
        const fname = "yt" + generateRandomString() + ".mp4";
        
        try {
            await exec(`yt-dlp -f "best[height<=720][ext=mp4]" -o "${fname}" "${url}"`);
        } catch (dlError) {
            await exec(`yt-dlp -f "best" -o "${fname}" "${url}"`);
        }

        await sendVideo(msg, url, author, velicina, fname);
    } catch (error) {
        console.error("Error processing YouTube:", error);
        return null;
    }
}

module.exports = {
    handleYouTube
};

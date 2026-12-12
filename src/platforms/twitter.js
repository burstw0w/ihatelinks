const getTwitterMedia = require("get-twitter-media");
const { downloadFile } = require("../utils/download");
const { generateRandomString } = require("../utils/fileUtils");
const { sendVideo } = require("../utils/sendMedia");

async function handleTwitter(msg, url, author, velicina) {
    console.log("Processing Twitter URL:", url);

    try {
        const normalizedUrl = url.replace("x.com", "twitter.com");
        
        const media = await getTwitterMedia(normalizedUrl, {
            buffer: true,
        });

        if (media.type !== "video") {
            console.log("Not a video tweet");
            return null;
        }

        const videoUrl = media.media[0].url;
        const fname = "tw" + generateRandomString() + ".mp4";
        
        await downloadFile(videoUrl, fname);
        await sendVideo(msg, url, author, velicina, fname);
    } catch (error) {
        console.error("Error processing Twitter:", error);
        return null;
    }
}

module.exports = {
    handleTwitter
};

const axios = require("axios");
const fs = require("fs");

const MediaType = Object.freeze({
    IMAGE: "image",
    VIDEO: "video",
});

async function downloadFile(url, fileName) {
    try {
        const response = await axios({
            method: "get",
            url,
            responseType: "stream",
            headers: /instagram|fbcdn|cdninstagram/.test(url)
                ? { Referer: "https://www.instagram.com/" }
                : undefined,
        });

        const writer = fs.createWriteStream(fileName);
        response.data.pipe(writer);

        return new Promise((resolve, reject) => {
            writer.on("finish", resolve);
            writer.on("error", reject);
        });
    } catch (error) {
        console.error(`Error downloading ${url}:`, error);
        throw error;
    }
}

async function checkFileType(url) {
    try {
        const headResponse = await axios.head(url);
        const contentType = headResponse.headers["content-type"];

        if (contentType === "image/jpeg") {
            return MediaType.IMAGE;
        } else if (contentType === "video/mp4") {
            return MediaType.VIDEO;
        } else {
            throw new Error(`Unsupported file type: ${contentType}`);
        }
    } catch (error) {
        console.error("An error occurred:", error.message);
    }
}

module.exports = {
    downloadFile,
    checkFileType,
    MediaType
};

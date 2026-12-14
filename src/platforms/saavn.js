const fs = require("fs");
const path = require("path");
const { execFile } = require("node:child_process");
const CryptoJS = require("crypto-js");

const API = "https://www.jiosaavn.com/api.php";
const DES_KEY = CryptoJS.enc.Utf8.parse("38346591");
const HEADERS = { "User-Agent": "Mozilla/5.0" };
const BITRATES = ["320", "160", "96"];

async function api(call, params) {
    const url = new URL(API);
    url.search = new URLSearchParams({
        __call: call,
        _format: "json",
        _marker: "0",
        api_version: "4",
        ctx: "web6dot0",
        ...params,
    }).toString();

    const res = await fetch(url, { headers: HEADERS });
    if (!res.ok) throw new Error(`JioSaavn ${call}: HTTP ${res.status}`);
    return res.json();
}

function decodeEntities(text) {
    return String(text || "")
        .replace(/&quot;/g, "\"")
        .replace(/&#0?39;|&apos;/g, "'")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&amp;/g, "&");
}

function primaryArtists(song) {
    const artists = song.more_info?.artistMap?.primary_artists || [];
    const names = artists.map(a => decodeEntities(a.name)).filter(Boolean);
    return names.length ? names.join(", ") : decodeEntities(song.more_info?.music || "Unknown Artist");
}

function toSong(raw) {
    const info = raw.more_info || {};
    return {
        id: raw.id,
        title: decodeEntities(raw.title),
        artist: primaryArtists(raw),
        album: decodeEntities(info.album),
        year: raw.year || "",
        duration: Number(info.duration) || 0,
        trackNumber: 0,
        image: (raw.image || "").replace(/\d+x\d+/, "500x500"),
        encryptedUrl: info.encrypted_media_url,
        has320: info["320kbps"] === "true" || info["320kbps"] === true,
    };
}

function toAlbum(raw) {
    return {
        id: raw.id,
        title: decodeEntities(raw.title),
        artist: decodeEntities(raw.subtitle) || "Various Artists",
        year: raw.year || "",
        songCount: Number(raw.more_info?.song_count) || 0,
        url: raw.perma_url,
    };
}

async function searchSongs(query, limit = 5) {
    const data = await api("search.getResults", { q: query, p: "1", n: String(limit) });
    return (data.results || []).filter(r => r.more_info?.encrypted_media_url).map(toSong);
}

async function searchAlbums(query, limit = 5) {
    const data = await api("search.getAlbumResults", { q: query, p: "1", n: String(limit) });
    return (data.results || []).map(toAlbum);
}

async function getAlbumSongs(albumId) {
    const data = await api("content.getAlbumDetails", { albumid: albumId });
    return (data.list || [])
        .filter(r => r.more_info?.encrypted_media_url)
        .map((raw, i) => ({ ...toSong(raw), trackNumber: i + 1 }));
}

function mediaUrl(song, bitrate) {
    const decrypted = CryptoJS.DES.decrypt(song.encryptedUrl, DES_KEY, { mode: CryptoJS.mode.ECB }).toString(CryptoJS.enc.Utf8);
    return decrypted.replace(/_\d+\.mp4(\?.*)?$/, `_${bitrate}.mp4`);
}

async function fetchToFile(url, file) {
    const res = await fetch(url, { headers: HEADERS });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1024) throw new Error(`Empty file from ${url}`);
    await fs.promises.writeFile(file, buf);
}

function ffmpeg(args) {
    return new Promise((resolve, reject) => {
        execFile("ffmpeg", ["-v", "error", "-y", ...args], (error, _stdout, stderr) => {
            if (error) reject(new Error(stderr || error.message));
            else resolve();
        });
    });
}

function safeName(text) {
    return text.replace(/[/\\?%*:|"<>\x00-\x1f]/g, "-").replace(/\s+/g, " ").trim().slice(0, 150);
}

function estimatedMB(song, bitrate) {
    return (song.duration * Number(bitrate)) / 8 / 1024 + 0.3;
}

function pickBitrate(song, maxMB) {
    const allowed = song.has320 ? BITRATES : BITRATES.slice(1);
    return allowed.find(b => !song.duration || estimatedMB(song, b) < maxMB) || allowed[allowed.length - 1];
}

async function downloadSong(song, dir, bitrate) {
    const base = safeName(`${song.trackNumber ? String(song.trackNumber).padStart(2, "0") + ". " : ""}${song.artist} - ${song.title}`);
    const raw = path.join(dir, `${song.id}.raw.mp4`);
    const cover = path.join(dir, `${song.id}.jpg`);
    const out = path.join(dir, `${base}.m4a`);

    await fetchToFile(mediaUrl(song, bitrate), raw);

    let hasCover = false;
    if (song.image) {
        hasCover = await fetchToFile(song.image, cover).then(() => true, () => false);
    }

    const meta = [
        "-metadata", `title=${song.title}`,
        "-metadata", `artist=${song.artist}`,
        "-metadata", `album=${song.album}`,
        "-metadata", `date=${song.year}`,
    ];
    if (song.trackNumber) meta.push("-metadata", `track=${song.trackNumber}`);

    try {
        const inputs = hasCover ? ["-i", raw, "-i", cover, "-map", "0:a", "-map", "1", "-disposition:v", "attached_pic"] : ["-i", raw, "-map", "0:a"];
        await ffmpeg([...inputs, "-c", "copy", ...meta, out]);
    } catch (err) {
        // Tagging is a nice extra: if ffmpeg fails, send the file untagged.
        console.error("ffmpeg tagging failed:", err.message);
        await fs.promises.rename(raw, out);
    }

    await fs.promises.rm(raw, { force: true });
    await fs.promises.rm(cover, { force: true });
    return out;
}

module.exports = {
    searchSongs,
    searchAlbums,
    getAlbumSongs,
    downloadSong,
    pickBitrate,
    BITRATES,
};
